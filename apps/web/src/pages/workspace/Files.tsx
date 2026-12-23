import type { FilePage } from '@threadbuz/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { messageOf } from '../../data/api.ts';
import { useFileUrl } from '../../lib/files.ts';
import { fullDate, when } from '../../lib/time.ts';
import { personOf, roomLabel, useWorkspaceView } from '../../lib/view.ts';
import { isSound } from '../../room/Sound.tsx';
import { Button, IconButton } from '../../ui/Button.tsx';
import { Empty } from '../../ui/Empty.tsx';
import { File, Icon, MessageSquare, Mic } from '../../ui/Icon.tsx';
import { useShell } from './context.ts';

/** Pictures shared in one conversation, or in all that this person can read. */
export function Files({ roomId, find }: { roomId?: string; find?: { q: string; from?: string } }) {
  const view = useWorkspaceView();
  const { store, go, open } = useShell();
  const url = useFileUrl();
  const client = useQueryClient();
  const [q, from] = [find?.q, find?.from];
  const queryKey = useMemo(() => ['files', store.userId, store.id, roomId ?? null, q ?? null, from ?? null], [store, roomId, q, from]);
  const list = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => store.api.get<FilePage>(`/files?${new URLSearchParams({ ...(roomId ? { room: roomId } : {}), ...(q ? { q } : {}), ...(from ? { from } : {}), ...(pageParam ? { before: pageParam } : {}) })}`, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
  });
  // Something happened in a conversation. It may have been a picture. Several changes in a row cause one request.
  const heads = view.rooms.filter((room) => !roomId || room.id === roomId).map((room) => room.headSeq).join();
  const seen = useRef(heads);
  useEffect(() => {
    if (seen.current === heads) return;
    const wait = setTimeout(() => {
      seen.current = heads;
      void client.invalidateQueries({ queryKey });
    }, 400);
    return () => clearTimeout(wait);
  }, [client, queryKey, heads]);

  if (list.isPending) return <div className="empty"><span className="spinner" role="status" aria-label="Loading files" /></div>;
  const files = list.data?.pages.flatMap((page) => page.files) ?? [];
  if (!files.length) {
    return list.isError ? (
      <Empty icon={File} title="Couldn’t load the files" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{messageOf(list.error)}</Empty>
    ) : find ? (
      <Empty icon={File} title="No file has that name">Files are found by the words in their name.</Empty>
    ) : (
      <Empty icon={File} title="No files yet">{roomId ? 'Pictures shared in this conversation appear here.' : 'Pictures from the conversations you can read appear here.'}</Empty>
    );
  }
  const show = (index: number) => {
    const file = files[index]!;
    open(null);
    go(`c/${file.roomId}${file.rootId ? `/t/${file.rootId}` : ''}?m=${file.messageId}`);
  };
  const pictures = files.filter((file) => !isSound(file));
  const openAt = (id: string) => open({ kind: 'pictures', shots: pictures.map((file) => ({ file, senderId: file.ownerId, at: file.sentAt })), start: pictures.findIndex((file) => file.id === id), onShow: (index) => show(files.indexOf(pictures[index]!)) });
  return (
    <div className="files">
      <ul>
        {files.map((file, index) => {
          const room = roomId ? undefined : view.rooms.find((item) => item.id === file.roomId);
          const person = personOf(view, file.ownerId).displayName;
          return (
            <li key={file.id}>
              <button type="button" className="thumb" aria-label={`Open ${file.name}`} onClick={() => (isSound(file) ? show(index) : openAt(file.id))}>
                {isSound(file) ? <Icon as={Mic} size={30} /> : <img src={url(file.id, 'preview')} alt="" loading="lazy" decoding="async" width={file.width ?? undefined} height={file.height ?? undefined} />}
              </button>
              <div className="facts">
                <b className="truncate" title={file.name}>{file.name}</b>
                <small className="truncate" title={fullDate(file.sentAt)}>{room ? `${roomLabel(view, room)} · ` : ''}{person} · {when(file.sentAt)}</small>
              </div>
              <IconButton icon={MessageSquare} size={16} label={`Show ${file.name} in conversation`} onClick={() => show(index)} />
            </li>
          );
        })}
      </ul>
      {list.hasNextPage ? <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show older files</Button> : null}
    </div>
  );
}
