import type { SavedMessage, SavedState } from '@threadbuz/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { messageOf } from '../../../data/api.ts';
import { dropSaved, listsKey, savedQuery, useUpToDate } from '../../../data/lists.ts';
import { pathTo } from '../../../lib/activity.ts';
import { useStore } from '../../../lib/store.ts';
import { when } from '../../../lib/time.ts';
import { Button, IconButton } from '../../../ui/Button.tsx';
import { Empty } from '../../../ui/Empty.tsx';
import { Bookmark, Check, Trash2, Undo2 } from '../../../ui/Icon.tsx';
import { useToast } from '../../../ui/Toast.tsx';
import { useShell } from '../context.ts';
import { Choices, Failed, Loading, MessageEntry, PageHead } from './parts.tsx';

const STATES: readonly { id: SavedState; label: string }[] = [{ id: 'open', label: 'To do' }, { id: 'done', label: 'Done' }];

/** Messages somebody put aside for themselves. Nobody else sees this list. */
export function Later() {
  const { store, go } = useShell();
  const toast = useToast();
  const client = useQueryClient();
  const { listsAt } = useStore(store);
  const [params, setParams] = useSearchParams();
  const state: SavedState = params.get('show') === 'done' ? 'done' : 'open';
  const list = useInfiniteQuery(savedQuery(store, state));
  useUpToDate([...listsKey(store), '/saved'], String(listsAt));
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  const save = (message: SavedMessage['message'], next: SavedState | null) =>
    store.marks.save(message, next).catch((error: unknown) => {
      toast(messageOf(error), { tone: 'error' });
      store.listsChanged();
    });
  const move = ({ message }: SavedMessage, next: SavedState | null, done: string) => {
    dropSaved(client, store, message.id);
    const moved = save(message, next);
    toast(done, { action: { label: 'Undo', run: () => void moved.then(() => save({ ...message, saved: next === 'open' }, state)) } });
  };

  return (
    <>
      <PageHead title="Later" />
      <div className="queue">
        <Choices label="Show" options={STATES} value={state} onChoose={(id) => setParams(id === 'done' ? { show: id } : {}, { replace: true })} />
        {list.isPending ? (
          <Loading label="Loading saved messages" />
        ) : !list.data ? (
          <Failed icon={Bookmark} title="Couldn’t load your saved messages" error={list.error} onRetry={() => void list.refetch()} />
        ) : !items.length ? (
          <Empty icon={Bookmark} title={state === 'open' ? 'Nothing saved' : 'Nothing done yet'}>{state === 'open' ? 'Bookmark a message to find it here. Only you see this list.' : 'What you tick off the list stays here.'}</Empty>
        ) : (
          <ul className="entries">
            {items.map((item) => (
              <MessageEntry
                key={item.message.id}
                message={item.message}
                note={state === 'done' && item.doneAt ? `Done ${when(item.doneAt)}` : `Saved ${when(item.savedAt)}`}
                onOpen={() => go(pathTo(item.message))}
                tools={
                  <>
                    {state === 'open' ? <IconButton icon={Check} label="Done" onClick={() => move(item, 'done', 'Done.')} /> : <IconButton icon={Undo2} label="Back to the list" onClick={() => move(item, 'open', 'Back on your list.')} />}
                    <IconButton icon={Trash2} label="Remove from Later" onClick={() => move(item, null, 'Removed from Later.')} />
                  </>
                }
              />
            ))}
          </ul>
        )}
        {list.hasNextPage ? <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show older</Button> : null}
      </div>
    </>
  );
}
