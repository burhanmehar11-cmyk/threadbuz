import { useMemo } from 'react';
import { useScheduled } from '../../../data/planning.ts';
import { messageOf } from '../../../data/api.ts';
import type { Scheduled } from '@threadbuz/contracts';
import { draftKey, readDraft, useDrafts, writeDraft } from '../../../lib/drafts.ts';
import { plainPreview } from '../../../lib/richtext.ts';
import { useStore } from '../../../lib/store.ts';
import { roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { RoomIcon } from '../../../shell/Sidebar.tsx';
import { IconButton } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { AlarmClock, Clock, Icon, MessageSquare, PenLine, RefreshCw, SquarePen, Trash2 } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { useShell } from '../context.ts';
import { moment } from '../planning.tsx';
import { Entry, PageHead } from './parts.tsx';

const PROBLEM: Record<NonNullable<Scheduled['problem']>, string> = { no_access: 'Not sent: you can’t write in this conversation any more.', archived: 'Not sent: the channel was archived.', read_only: 'Not sent: the workspace was read-only.', gone: 'Not sent: the thread was deleted.' };

/** What was started but not sent, what is planned for later, and what couldn’t be sent from this browser. */
export function Drafts() {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const planned = useScheduled(store);
  const toast = useToast();
  const drafts = useDrafts(useMemo(() => ({ userId: store.userId, workspaceId: store.id }), [store]));
  const failed = useStore(store.outbox).items.filter((item) => item.state === 'failed');

  const place = (roomId: string, rootId: string | null) => {
    const room = view.rooms.find((item) => item.id === roomId);
    return {
      picture: <span className="entry-place">{room ? <RoomIcon room={room} size={room.kind === 'dm' ? 31 : 19} /> : <Icon as={MessageSquare} size={19} />}</span>,
      lead: <><b>{room ? roomLabel(view, room) : 'A conversation you can’t open any more'}</b>{rootId ? ' · in a thread' : ''}</>,
      onOpen: () => go(`c/${roomId}${rootId ? `/t/${rootId}` : ''}`),
    };
  };
  const remove = (item: Scheduled, then?: () => void) =>
    void store.api.del(`/scheduled/${item.id}`).then(
      () => {
        store.ownChanged();
        then?.();
      },
      (error: unknown) => toast(messageOf(error), { tone: 'error' }),
    );
  const edit = (item: Scheduled) =>
    remove(item, () => {
      const key = draftKey({ userId: store.userId, workspaceId: store.id }, item.roomId, item.rootId);
      const there = readDraft(key).trim();
      writeDraft(key, there ? `${there}\n${item.body}` : item.body);
      go(`c/${item.roomId}${item.rootId ? `/t/${item.rootId}` : ''}`);
    });
  const later = (kind: Scheduled['kind'], title: string) => {
    const items = planned.filter((item) => item.kind === kind);
    return items.length ? (
      <section aria-label={title}>
        <h2 className="list-title">{title}</h2>
        <ul className="entries">
          {items.map((item) => {
            const where = place(item.roomId, item.rootId);
            return (
              <Entry
                key={item.id}
                {...where}
                {...(kind === 'reminder' ? { picture: <span className="entry-place"><Icon as={AlarmClock} size={19} /></span>, onOpen: () => go(`c/${item.roomId}?m=${item.messageId}`) } : {})}
                at={null}
                text={kind === 'message' ? plainPreview(item.body, 280) : 'You’ll find the message in Activity then.'}
                note={item.problem ? <span className="error">{PROBLEM[item.problem]}</span> : `${kind === 'message' ? 'Goes out' : 'Reminds you'} ${moment(item.runAt)}`}
                tools={
                  <>
                    <IconButton icon={Clock} label="Change the time" onClick={() => open({ kind: 'when', plan: { kind: 'move', item } })} />
                    {kind === 'message' ? <IconButton icon={PenLine} label="Edit as a draft" onClick={() => edit(item)} /> : null}
                    <IconButton icon={Trash2} label={kind === 'message' ? 'Delete planned message' : 'Delete reminder'} onClick={() => remove(item, () => toast('Deleted.'))} />
                  </>
                }
              />
            );
          })}
        </ul>
      </section>
    ) : null;
  };
  if (!drafts.length && !failed.length && !planned.length) {
    return (
      <>
        <PageHead title="Drafts" />
        <Empty icon={SquarePen} title="No drafts">Messages you start and don’t send are kept here, on all your devices. So is what you plan to send later.</Empty>
      </>
    );
  }
  return (
    <>
      <PageHead title="Drafts" />
      <div className="queue">
        {failed.length ? (
          <section aria-labelledby="unsent">
            <h2 id="unsent" className="list-title">Not sent</h2>
            <ul className="entries">
              {failed.map((item) => (
                <Entry
                  key={item.clientMessageId}
                  {...place(item.roomId, item.rootId)}
                  at={item.createdAt}
                  text={plainPreview(item.body, 280) || (item.files.length > 1 ? `${item.files.length} pictures` : (item.files[0]?.name ?? ''))}
                  note={<span className="error">{item.error ?? 'Couldn’t send.'}</span>}
                  tools={
                    <>
                      <IconButton icon={RefreshCw} label="Send again" onClick={() => store.outbox.retry(item.clientMessageId)} />
                      <IconButton icon={Trash2} label="Discard" onClick={() => store.outbox.discard(item.clientMessageId)} />
                    </>
                  }
                />
              ))}
            </ul>
          </section>
        ) : null}
        {later('message', 'To be sent later')}
        {later('reminder', 'Reminders')}
        {drafts.length ? (
          <section aria-labelledby={failed.length || planned.length ? 'started' : undefined} aria-label={failed.length || planned.length ? undefined : 'Drafts'}>
            {failed.length || planned.length ? <h2 id="started" className="list-title">Started</h2> : null}
            <ul className="entries">
              {drafts.map((draft) => (
                <Entry
                  key={draft.key}
                  {...place(draft.roomId, draft.rootId)}
                  at={null}
                  text={plainPreview(draft.text, 280)}
                  tools={
                    <IconButton
                      icon={Trash2}
                      label="Delete draft"
                      onClick={() => {
                        writeDraft(draft.key, '');
                        toast('Draft deleted.', { action: { label: 'Undo', run: () => writeDraft(draft.key, draft.text) } });
                      }}
                    />
                  }
                />
              ))}
            </ul>
          </section>
        ) : null}
        <p className="sub list-foot">Drafts are the same on all your devices. Signing out removes them from this browser.</p>
      </div>
    </>
  );
}
