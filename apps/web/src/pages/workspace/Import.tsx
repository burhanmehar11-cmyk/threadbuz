import { IMPORT_BATCH, type ImportRun, type ManagedMember } from '@threadbuz/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, messageOf } from '../../data/api.ts';
import { readDay, readExport, roomNameOf, type SlackExport } from '../../lib/slack.ts';
import { when } from '../../lib/time.ts';
import { unzip } from '../../lib/unzip.ts';
import { Button } from '../../ui/Button.tsx';
import { FormError } from '../../ui/Field.tsx';
import { useToast } from '../../ui/Toast.tsx';
import { useShell } from './context.ts';

interface Counted {
  file: SlackExport;
  /** Messages per channel, and lines without words. */
  counts: Map<string, number>;
  skipped: number;
}
/** Reads everything once, so what is shown before the import is what really comes. */
async function look(chosen: File): Promise<Counted> {
  const file = await readExport(await unzip(chosen));
  const counts = new Map<string, number>();
  let skipped = 0;
  for (const channel of file.channels) {
    let count = 0;
    for (const day of channel.days) {
      const read = await readDay(day, file.names);
      count += read.messages.length;
      skipped += read.skipped;
    }
    counts.set(channel.id, count);
  }
  return { file, counts, skipped };
}
const said = (error: unknown) => (error instanceof ApiError || !(error instanceof Error) ? messageOf(error) : error.message);
const n = (count: number, one: string) => `${count.toLocaleString()} ${count === 1 ? one : `${one}s`}`;

export function ImportSlack() {
  const { store } = useShell();
  const client = useQueryClient();
  const toast = useToast();
  const key = ['imports', store.id];
  const runs = useQuery({ queryKey: key, queryFn: ({ signal }) => store.api.get<{ imports: ImportRun[] }>('/imports', { signal }), staleTime: 0 });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [allowed, setAllowed] = useState(false);
  const [progress, setProgress] = useState(0);
  const reading = useMutation({ mutationFn: look, onSuccess: ({ file, counts }) => setPicked(new Set(file.channels.filter((channel) => counts.get(channel.id) && !channel.archived).map((channel) => channel.id))) });
  const found = reading.data;
  const total = found ? [...picked].reduce((sum, id) => sum + (found.counts.get(id) ?? 0), 0) : 0;

  const bringing = useMutation({
    mutationFn: async ({ file }: Counted) => {
      setProgress(0);
      const { members } = await store.api.get<{ members: ManagedMember[] }>('/members');
      const here = new Map(members.map((member) => [member.email.toLowerCase(), member.userId]));
      const { id } = await store.api.post<{ id: string }>('/imports');
      let sent = 0;
      let added = 0;
      for (const channel of file.channels.filter((item) => picked.has(item.id))) {
        const memberIds = channel.emails.map((email) => here.get(email)).filter((member) => member !== undefined);
        const { roomId } = await store.api.post<{ roomId: string }>(`/imports/${id}/rooms`, { source: `slack:${channel.id}`, name: roomNameOf(channel), topic: channel.topic, memberIds });
        for (const day of channel.days) {
          const { messages } = await readDay(day, file.names);
          for (let at = 0; at < messages.length; at += IMPORT_BATCH) {
            const batch = messages.slice(at, at + IMPORT_BATCH);
            added += (await store.api.post<{ added: number }>(`/imports/${id}/messages`, { roomId, messages: batch })).added;
            setProgress((sent += batch.length));
          }
        }
      }
      await store.api.post(`/imports/${id}/finish`);
      return { added, sent };
    },
    onSuccess: ({ added, sent }) => {
      toast(added === sent ? `${n(added, 'message')} imported.` : `${n(added, 'message')} imported. ${n(sent - added, 'message')} had been here already.`);
      reading.reset();
      setAllowed(false);
    },
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: key }), store.refreshRooms()]),
  });
  const undoing = useMutation({
    mutationFn: (id: string) => store.api.post<{ kept: number }>(`/imports/${id}/undo`),
    onSuccess: ({ kept }) => toast(kept ? `Taken back. ${n(kept, 'message')} stayed, because somebody has answered since.` : 'Taken back.'),
    onError: (error) => toast(messageOf(error), { tone: 'error' }),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: key }), store.refreshRooms()]),
  });
  const busy = bringing.isPending;
  const past = runs.data?.imports ?? [];
  return (
    <section className="panel wide" aria-labelledby="import">
      <h2 id="import">Bring conversations from Slack</h2>
      <p className="sub">In Slack, an owner exports the public channels as a ZIP file. Choose that file here. It is read in your browser, and nothing is sent before you say so. Files and pictures from Slack don’t come along, and private channels and direct messages stay out.</p>
      <label className="btn file-button">
        {reading.isPending ? 'Reading…' : found ? 'Choose another file' : 'Choose a file'}
        <input type="file" className="sr-only" accept=".zip,application/zip" disabled={reading.isPending || busy} onChange={(event) => {
          const [file] = event.target.files ?? [];
          event.target.value = '';
          bringing.reset();
          if (file) reading.mutate(file);
        }} />
      </label>
      {reading.isError ? <FormError>{said(reading.error)}</FormError> : null}
      {found ? (
        <div className="import">
          <h3>What this file holds</h3>
          <ul className="pick">
            {found.file.channels.map((channel) => {
              const count = found.counts.get(channel.id) ?? 0;
              return (
                <li key={channel.id}>
                  <label className="check">
                    <input type="checkbox" disabled={busy || !count} checked={picked.has(channel.id)} onChange={(event) => {
                      const next = new Set(picked);
                      if (event.target.checked) next.add(channel.id);
                      else next.delete(channel.id);
                      setPicked(next);
                    }} />
                    <span>#{roomNameOf(channel)} <span className="sub">{count ? n(count, 'message') : 'nothing to import'}{channel.archived ? ', archived in Slack' : ''}</span></span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="sub">Each becomes a public channel that everyone here can find.{found.skipped ? ` ${n(found.skipped, 'line')} without words, such as “joined the channel”, ${found.skipped === 1 ? 'is' : 'are'} left out.` : ''}{found.file.leftOut ? ` ${n(found.file.leftOut, 'private conversation')} in the file ${found.file.leftOut === 1 ? 'stays' : 'stay'} out.` : ''} Every message shows who wrote it and that it was imported.</p>
          <label className="check"><input type="checkbox" checked={allowed} disabled={busy} onChange={(event) => setAllowed(event.target.checked)} /> <span>I may bring these conversations here, and the people in them know.</span></label>
          {bringing.isError ? <FormError>{said(bringing.error)} What arrived before that is there. Start again to continue: nothing comes twice.</FormError> : null}
          {busy ? <div className="meter"><progress max={total || 1} value={progress} aria-label="Imported so far" /><p className="hint" role="status">{progress.toLocaleString()} of {n(total, 'message')}. Keep this page open.</p></div> : null}
          <Button variant="primary" busy={busy} disabled={!total || !allowed} onClick={() => bringing.mutate(found)}>Import {n(total, 'message')}</Button>
        </div>
      ) : null}
      {past.length ? (
        <ul className="log">
          {past.map((run) => (
            <li key={run.id}>
              <span><b>{run.state === 'undone' ? 'Taken back' : run.state === 'running' ? 'Not finished' : 'Imported'}</b>, {n(run.added, 'message')}, {when(run.createdAt)}</span>
              {run.state === 'undone' ? null : <Button variant="quiet" busy={undoing.isPending && undoing.variables === run.id} disabled={busy || undoing.isPending} onClick={() => undoing.mutate(run.id)}>Take back</Button>}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
