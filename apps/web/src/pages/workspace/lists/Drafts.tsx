import { useMemo } from 'react';
import { useDrafts, writeDraft } from '../../../lib/drafts.ts';
import { plainPreview } from '../../../lib/richtext.ts';
import { useStore } from '../../../lib/store.ts';
import { roomLabel, useWorkspaceView } from '../../../lib/view.ts';
import { RoomIcon } from '../../../shell/Sidebar.tsx';
import { IconButton } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { Icon, MessageSquare, RefreshCw, SquarePen, Trash2 } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { useShell } from '../context.ts';
import { Entry, PageHead } from './parts.tsx';

/** What was started but not sent, and what couldn't be sent. Both exist in this browser only. */
export function Drafts() {
  const view = useWorkspaceView();
  const { store, go } = useShell();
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
  if (!drafts.length && !failed.length) {
    return (
      <>
        <PageHead title="Drafts" />
        <Empty icon={SquarePen} title="No drafts">Messages you start and don’t send are kept here, in this browser.</Empty>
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
        {drafts.length ? (
          <section aria-labelledby={failed.length ? 'started' : undefined} aria-label={failed.length ? undefined : 'Drafts'}>
            {failed.length ? <h2 id="started" className="list-title">Started</h2> : null}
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
        <p className="sub list-foot">Drafts are kept in this browser. Signing out removes them.</p>
      </div>
    </>
  );
}
