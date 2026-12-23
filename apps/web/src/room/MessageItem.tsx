import { memo, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { FileRef, Member, Message } from '@threadbuz/contracts';
import { localPicture } from '../data/attachments.ts';
import { Avatar } from '../ui/Avatar.tsx';
import { IconButton } from '../ui/Button.tsx';
import { EmojiPicker } from '../ui/Emoji.tsx';
import { Menu, type Anchor, type MenuItem } from '../ui/Menu.tsx';
import { AlarmClock, Bookmark, BookmarkCheck, Check, ChevronDown, ChevronRight, CircleCheck, ClipboardCheck, Copy, Ellipsis, Forward, Icon, Link2, MailOpen, MessageSquare, PenLine, Pin, PinOff, Smile, Trash2 } from '../ui/Icon.tsx';
import { listed } from '../lib/activity.ts';
import { useFileUrl } from '../lib/files.ts';
import { isEmojiOnly, plainPreview } from '../lib/richtext.ts';
import { clock, clockFace, fullDate, when } from '../lib/time.ts';
import { decisionLine, REVIEW_LABEL, REVIEW_TONE, reviewsOf } from '../lib/reviews.ts';
import type { MessageActions, TimelineMessage } from '../lib/view.ts';
import { RichText } from './RichText.tsx';
import { isSound, SoundMessage } from './Sound.tsx';
import { useShared } from './shared.ts';

interface MessageItemProps {
  message: TimelineMessage;
  author: Pick<Member, 'displayName' | 'avatar' | 'statusEmoji' | 'statusText' | 'company'>;
  /** Members who replied, most recent first. */
  repliers: Member[];
  meId: string;
  compact: boolean;
  inThread?: boolean;
  canPost: boolean;
  canRequestReview: boolean;
  avatarSize?: number;
  flash?: boolean;
  /** Takes the place of the text while its author changes it. */
  editor?: ReactNode;
  actions: MessageActions;
  nameOf: (userId: string) => string;
}

export const MessageItem = memo(function MessageItem(props: MessageItemProps) {
  const { message, author, repliers, meId, compact, inThread, canPost, canRequestReview, editor, actions, nameOf } = props;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [picker, setPicker] = useState<Anchor | null>(null);
  const mine = message.senderId === meId;
  const deleted = message.deletedAt !== null;
  const settled = !message.local;
  const interactive = settled && !deleted && !editor;
  const reviews = reviewsOf(message);
  const linked = useShared(deleted ? '' : message.body);
  const { react, toggleSaved, togglePinned, markUnread, requestReview, openReview, openImage, remind, share, makeTask } = actions;
  const domId = `${inThread ? 'reply' : 'message'}-${message.id}`;
  const reacted = ({ mine: own, userIds }: Message['reactions'][number]) => [...(own ? ['You'] : []), ...userIds.filter((id) => id !== meId).map(nameOf)];

  if (message.kind === 'system') {
    const { notice } = message;
    return (
      <article className="message event" id={domId} data-message={message.id} aria-label={when(message.createdAt)}>
        <div className="gutter">{notice ? <span className={`event-mark ${REVIEW_TONE[notice.outcome]}`}><Icon as={notice.outcome === 'approved' ? Check : PenLine} size={16} /></span> : null}</div>
        <div className="body">
          <p><b>{notice ? decisionLine(notice) : message.body}</b> <time dateTime={message.createdAt} title={fullDate(message.createdAt)}>{clock(message.createdAt)}</time></p>
          {notice?.feedback ? <blockquote dir="auto">{notice.feedback}</blockquote> : null}
          {notice && openReview ? <button type="button" className="link" onClick={() => openReview(notice.deliverableId)}>Open the review</button> : null}
        </div>
      </article>
    );
  }

  const items: MenuItem[] = [];
  if (interactive && canPost && react) items.push({ label: 'Add reaction', icon: Smile, onSelect: () => menu && setPicker(menu) });
  if (settled && !inThread) items.push({ label: canPost && !deleted ? 'Reply in thread' : 'Open thread', icon: MessageSquare, onSelect: () => actions.openThread(message) });
  if (interactive) {
    if (toggleSaved) items.push({ label: message.saved ? 'Remove from Later' : 'Save for later', icon: message.saved ? BookmarkCheck : Bookmark, onSelect: () => toggleSaved(message) });
    if (remind) items.push({ label: 'Remind me…', icon: AlarmClock, onSelect: () => remind(message) });
    if (makeTask && canPost) items.push({ label: 'Make a task…', icon: CircleCheck, onSelect: () => makeTask(message) });
    if (share) items.push({ label: 'Share message…', icon: Forward, onSelect: () => share(message) });
    items.push({ label: 'Copy link', icon: Link2, onSelect: () => actions.copyLink(message) }, { label: 'Copy text', icon: Copy, disabled: !message.body, onSelect: () => void navigator.clipboard?.writeText(message.body) });
    if (!inThread && markUnread) items.push({ label: 'Mark unread from here', icon: MailOpen, onSelect: () => markUnread(message) });
    if (canPost && togglePinned) items.push({ label: message.pinned ? 'Unpin from conversation' : 'Pin to conversation', icon: message.pinned ? PinOff : Pin, onSelect: () => togglePinned(message) });
    if (canRequestReview && requestReview) items.push('separator', { label: 'Request review', icon: ClipboardCheck, onSelect: () => requestReview(message) });
    if (mine && canPost) {
      items.push('separator');
      if (!message.importedFrom) items.push({ label: 'Edit message', icon: PenLine, onSelect: () => actions.edit(message) });
      items.push({ label: 'Delete message', icon: Trash2, danger: true, onSelect: () => actions.remove(message) });
    }
  }

  /** Single keys, only while the message itself has the focus, so they never get in the way of writing. */
  const byKey = (key: string, element: HTMLElement): (() => void) | undefined => {
    if (settled && !inThread && (key === 't' || key === 'Enter')) return () => actions.openThread(message);
    if (!interactive) return undefined;
    if (key === 'r' && canPost && react) return () => setPicker({ element });
    if (key === 'a' && toggleSaved) return () => toggleSaved(message);
    if (key === 'p' && canPost && togglePinned) return () => togglePinned(message);
    if (key === 'u' && !inThread && markUnread) return () => markUnread(message);
    if (key === 'e' && mine && canPost) return () => actions.edit(message);
    if (key === 'Delete' && mine && canPost) return () => actions.remove(message);
    return undefined;
  };

  const time = <time dateTime={message.createdAt} title={fullDate(message.createdAt)}>{(compact ? clockFace : clock)(message.createdAt)}</time>;
  const classes = ['message', compact ? 'compact' : '', deleted ? 'deleted' : '', menu || picker ? 'menu-open' : '', message.local ? (message.local.state === 'failed' ? 'failed' : 'pending') : '', props.flash ? 'flash' : '', !deleted && !message.files.length && isEmojiOnly(message.body) ? 'jumbo' : ''].filter(Boolean).join(' ');

  return (
    <article
      id={domId}
      data-message={message.id}
      tabIndex={-1}
      className={classes}
      aria-label={`${author.displayName}, ${when(message.createdAt)}`}
      onKeyDown={(event) => {
        // Shift+F10 and the menu key open the same actions a pointer reaches by hovering.
        if ((event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) && items.length) {
          event.preventDefault();
          setMenu({ element: event.target as HTMLElement });
          return;
        }
        if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
        const run = byKey(event.key.length === 1 ? event.key.toLowerCase() : event.key, event.currentTarget);
        if (!run) return;
        event.preventDefault();
        event.stopPropagation();
        run();
      }}
    >
      {compact ? (
        <div className="gutter">{time}</div>
      ) : (
        <button type="button" className="portrait" tabIndex={-1} aria-label={`${author.displayName}’s profile`} disabled={Boolean(message.importedFrom)} onClick={() => actions.openProfile(message.senderId)}>
          <Avatar id={message.importedFrom ?? message.senderId} name={author.displayName} src={author.avatar} size={props.avatarSize ?? (inThread ? 31 : 39)} />
        </button>
      )}
      <div className="body">
        {compact ? null : (
          <div className="by">
            {message.importedFrom
              ? <><b className="name">{author.displayName}</b> <span className="tag" title={message.fromApp ? `${nameOf(message.senderId)} connected this app.` : `${nameOf(message.senderId)} imported this message. The name comes from the file.`}>{message.fromApp ? 'App' : 'Imported'}</span></>
              : <button type="button" className="name" onClick={() => actions.openProfile(message.senderId)}>{author.displayName}</button>}
            {author.company ? <span className="tag" title={`Guest from ${author.company}`}>{author.company}</span> : null}
            {author.statusEmoji ? <span className="status" title={author.statusText || undefined}>{author.statusEmoji}</span> : null}
            {time}
            <span className="marks">
              {message.pinned ? <span title="Pinned"><Icon as={Pin} size={13} /><span className="sr-only">Pinned</span></span> : null}
              {message.saved ? <span title="Saved for later"><Icon as={BookmarkCheck} size={14} /><span className="sr-only">Saved for later</span></span> : null}
            </span>
          </div>
        )}
        {editor ?? (deleted ? (
          <div className="copy">This message was deleted.</div>
        ) : message.body ? (
          <div className="copy">
            <RichText body={message.body} mentions={message.mentions} meId={meId} onMention={actions.openProfile} />
            {message.editedAt ? <small title={`Edited ${fullDate(message.editedAt)}`}> (edited)</small> : null}
          </div>
        ) : null)}
        {editor ? null : linked}
        {message.files.filter(isSound).map((file) => <SoundMessage key={file.id} file={file} />)}
        {message.files.some((file) => !isSound(file)) ? <Pictures files={message.files.filter((file) => !isSound(file))} onOpen={(id) => openImage(message, id)} /> : null}
        {message.reactions.length || reviews.length ? (
          <div className="pills">
            {message.reactions.map((reaction) => (
              <button
                key={reaction.emoji}
                type="button"
                className="pill"
                aria-pressed={reaction.mine}
                disabled={!canPost || !react}
                title={reacted(reaction).join(', ')}
                aria-label={`${reaction.emoji} ${reaction.count}: ${listed(reacted(reaction))}. ${reaction.mine ? 'Remove your reaction' : 'React with this'}`}
                onClick={() => react?.(message, reaction.emoji)}
              >
                {reaction.emoji} <span>{reaction.count}</span>
              </button>
            ))}
            {message.reactions.length && canPost && react ? (
              <button type="button" className="pill" aria-label="Add another reaction" title="Add another reaction" onClick={(event) => setPicker({ element: event.currentTarget })}>
                <Icon as={Smile} size={15} />
              </button>
            ) : null}
            {reviews.map((review) => (
              <button key={review.deliverableId} type="button" className={`pill review-pill ${REVIEW_TONE[review.state]}`} title={review.title} aria-label={`Client review “${review.title}”, version ${review.ordinal}: ${REVIEW_LABEL[review.state]}`} onClick={() => openReview?.(review.deliverableId)}>
                <Icon as={ClipboardCheck} size={14} />
                v{review.ordinal} · {REVIEW_LABEL[review.state]}
              </button>
            ))}
          </div>
        ) : null}
        {message.replyCount && !inThread ? (
          <button type="button" className="replies" onClick={() => actions.openThread(message)}>
            {repliers.map((person) => <Avatar key={person.userId} id={person.userId} name={person.displayName} src={person.avatar} size={21} />)}
            <b>{message.replyCount} {message.replyCount === 1 ? 'reply' : 'replies'}</b>
            {message.lastReplyAt ? <small>Last reply {when(message.lastReplyAt)}</small> : null}
          </button>
        ) : null}
        {message.local?.state === 'sending' ? <div className="send-state sub" role="status">Sending…</div> : null}
        {message.local?.state === 'failed' ? (
          <div className="send-state failed" role="alert">
            {message.local.error ?? 'Couldn’t send.'}
            <button type="button" onClick={() => actions.retry(message)}>Retry</button>
            <button type="button" onClick={() => actions.discard(message)}>Discard</button>
          </div>
        ) : null}
      </div>
      {items.length ? (
        <div className="actions" role="group" aria-label={`Actions for ${plainPreview(message.body, 40) || 'this message'}`}>
          {interactive && canPost && react ? <IconButton icon={Smile} label="Add reaction" onClick={(event) => setPicker({ element: event.currentTarget })} /> : null}
          {inThread ? null : <IconButton icon={MessageSquare} label="Reply in thread" onClick={() => actions.openThread(message)} />}
          {interactive && toggleSaved ? <IconButton icon={Bookmark} className="fill" active={message.saved} label={message.saved ? 'Remove from Later' : 'Save for later'} onClick={() => toggleSaved(message)} /> : null}
          <IconButton icon={Ellipsis} className="more" label="More actions" aria-haspopup="menu" aria-expanded={menu !== null} onClick={(event) => setMenu({ element: event.currentTarget })} />
        </div>
      ) : null}
      {menu ? <Menu anchor={menu} items={items} label="Message actions" onClose={() => setMenu(null)} /> : null}
      {picker ? (
        <EmojiPicker
          anchor={picker}
          label="Add a reaction"
          onClose={() => setPicker(null)}
          onPick={(emoji) => {
            setPicker(null);
            picker.element.focus();
            react?.(message, emoji);
          }}
        />
      ) : null}
    </article>
  );
});

/** One picture has its name above it, which also folds it away. Several stand side by side. */
function Pictures({ files, onOpen }: { files: FileRef[]; onOpen: (fileId: string) => void }) {
  const [folded, setFolded] = useState(false);
  if (files.length > 1) return <div className="gallery">{files.map((file) => <Picture key={file.id} file={file} onOpen={() => onOpen(file.id)} />)}</div>;
  const [file] = files as [FileRef];
  return (
    <>
      <button type="button" className="file-line" aria-expanded={!folded} onClick={() => setFolded(!folded)}>
        {file.name}
        <Icon as={folded ? ChevronRight : ChevronDown} size={13} />
      </button>
      {folded ? null : <Picture file={file} onOpen={() => onOpen(file.id)} />}
    </>
  );
}

/** The space comes from the stored measurements, so the conversation doesn't jump when the picture arrives. */
function Picture({ file, onOpen }: { file: FileRef; onOpen: () => void }) {
  const url = useFileUrl();
  /** The address that didn't work. */
  const [bad, setBad] = useState<string | null>(null);
  const { id, name, width, height } = file;
  const local = localPicture(id);
  const remote = url(id, 'preview');
  const failed = bad === remote;
  useEffect(() => {
    if (!failed) return;
    const again = () => setBad(null);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [failed]);
  const src = local && bad !== local ? local : remote;
  // A strip is cut to a shape that can still be seen and clicked. The viewer shows all of it.
  const space = width && height ? ({ '--wide': Math.max(width, 80), '--shape': Math.min(5, Math.max(0.45, width / height)) } as CSSProperties) : undefined;
  return (
    <button type="button" className={space ? 'art sized' : 'art'} style={space} aria-label={`Open ${name}`} onClick={onOpen}>
      {failed ? (
        <span className="missing">This picture can’t be shown right now.</span>
      ) : (
        <img src={src} alt={name} loading="lazy" decoding="async" width={width ?? undefined} height={height ?? undefined} onError={() => setBad(src)} />
      )}
    </button>
  );
}
