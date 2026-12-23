import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { compareSeq, type Member } from '@threadbuz/contracts';
import { ArrowDown, Icon } from '../ui/Icon.tsx';
import { fromOthers, lastFromOthers } from '../data/timeline.ts';
import { decisionLine } from '../lib/reviews.ts';
import { plainPreview } from '../lib/richtext.ts';
import { dayKey, dayLabel } from '../lib/time.ts';
import { authorOf, personOf, useWorkspaceView, type MessageActions, type TimelineMessage } from '../lib/view.ts';
import { MessageItem } from './MessageItem.tsx';

const GROUP_WINDOW_MS = 5 * 60_000;
const NEAR_BOTTOM_PX = 80;

interface TimelineProps {
  label: string;
  messages: TimelineMessage[];
  state: 'loading' | 'ready' | 'error';
  hasOlder: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
  /** Loading more failed. It then waits for the button instead of asking again on every scroll. */
  moreFailed?: boolean;
  /** True while viewing an old part of the history. */
  hasNewer?: boolean;
  loadingNewer?: boolean;
  onLoadNewer?: () => void;
  onJumpToLatest?: () => void;
  onRetry?: () => void;
  /** Read position when the room was opened. Messages after it get the "New" line. */
  unreadAfter?: string | null;
  /** Scroll to and highlight one message. */
  target?: { id: string; nonce: string | number } | null;
  canPost: boolean;
  canRequestReview: boolean;
  inThread?: boolean;
  /** Replies in the whole thread, which can be more than the loaded page. */
  replyTotal?: number;
  /** Shown above the oldest message once history is complete. */
  intro?: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  /** The message being changed, and what replaces its text meanwhile. */
  editing?: { id: string; editor: ReactNode } | null;
  actions: MessageActions;
  /** The newest message of someone else is on screen in a focused window. */
  onSeen?: (seq: string) => void;
}

export function Timeline(props: TimelineProps) {
  const { messages, state, hasOlder, hasNewer, unreadAfter, target, inThread, onSeen, onLoadOlder, onLoadNewer, editing } = props;
  const view = useWorkspaceView();
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const anchor = useRef<{ firstId: string | undefined; height: number }>({ firstId: undefined, height: 0 });
  const positioned = useRef(false);
  const [atBottom, setAtBottom] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const lastAnnounced = useRef<string | null>(null);

  const newest = messages.at(-1);
  const firstUnreadId = useMemo(() => {
    if (!unreadAfter) return null;
    // What a thread is about is no news in it.
    return messages.slice(inThread ? 1 : 0).find((message) => fromOthers(message, view.me.userId) && compareSeq(message.seq, unreadAfter) > 0)?.id ?? null;
  }, [messages, unreadAfter, inThread, view.me.userId]);

  const toBottom = useCallback(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, []);

  const reportSeen = useCallback(() => {
    if (!onSeen || !stick.current || hasNewer || document.visibilityState !== 'visible' || !document.hasFocus()) return;
    const last = lastFromOthers(messages, view.me.userId);
    if (last) onSeen(last.seq);
  }, [messages, hasNewer, onSeen, view.me.userId]);

  // Keep the reader's place: older pages push content down, new messages follow only at the bottom.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    if (state !== 'ready') {
      // Whatever loads next is a new view and finds its own place.
      positioned.current = false;
      stick.current = true;
      return;
    }
    const firstId = messages[0]?.id;
    if (!positioned.current) {
      positioned.current = true;
      const marker = firstUnreadId ? element.querySelector<HTMLElement>('.new-line') : null;
      if (target) stick.current = false;
      else if (marker && element.scrollHeight - marker.offsetTop > element.clientHeight) {
        element.scrollTop = marker.offsetTop - 24;
        stick.current = false;
        setAtBottom(false);
      } else toBottom();
    } else if (anchor.current.firstId && firstId !== anchor.current.firstId && messages.some((message) => message.id === anchor.current.firstId)) {
      element.scrollTop += element.scrollHeight - anchor.current.height;
    } else if (stick.current) toBottom();
    anchor.current = { firstId, height: element.scrollHeight };
  }, [messages, state, firstUnreadId, target, toBottom]);

  // Late layout, such as an image finishing, must not leave the newest message below the fold.
  useEffect(() => {
    const element = inner.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (stick.current && positioned.current) toBottom();
      if (scroller.current) anchor.current.height = scroller.current.scrollHeight;
    });
    observer.observe(element);
    if (scroller.current) observer.observe(scroller.current);
    return () => observer.disconnect();
  }, [toBottom]);

  useEffect(() => {
    if (!target || state !== 'ready') return;
    const node = scroller.current?.querySelector<HTMLElement>(`[data-message="${target.id}"]`);
    if (!node) return;
    stick.current = false;
    node.scrollIntoView({ block: 'center' });
    node.classList.remove('flash');
    void node.offsetWidth;
    node.classList.add('flash');
    node.querySelector<HTMLElement>('.name, .copy button, button')?.focus({ preventScroll: true });
  }, [target, state]);

  useEffect(reportSeen, [reportSeen]);
  useEffect(() => {
    const onFocus = () => reportSeen();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [reportSeen]);

  // Announce arrivals one at a time instead of re-reading the whole log.
  useEffect(() => {
    if (state !== 'ready' || !newest) return;
    if (lastAnnounced.current && lastAnnounced.current !== newest.id && newest.senderId !== view.me.userId && !newest.deletedAt) {
      setAnnouncement(newest.kind === 'system' ? (newest.notice ? decisionLine(newest.notice) : newest.body) : `${authorOf(view, newest).displayName}: ${plainPreview(newest.body) || 'sent a picture'}`);
    }
    lastAnnounced.current = newest.id;
  }, [newest, state, view]);

  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    stick.current = distance < NEAR_BOTTOM_PX && !hasNewer;
    setAtBottom(distance < NEAR_BOTTOM_PX);
    if (positioned.current && !props.moreFailed) {
      if (element.scrollTop < 400 && hasOlder && !props.loadingOlder) onLoadOlder?.();
      if (distance < 400 && hasNewer && !props.loadingNewer) onLoadNewer?.();
    }
    if (stick.current) reportSeen();
  };

  /** The arrows walk from message to message, once the conversation or one of its messages has the focus. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const here = event.target as HTMLElement;
    if (here !== event.currentTarget && !here.matches('[data-message]')) return;
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-message]')];
    const at = all.indexOf(here);
    const next = at < 0 ? all.at(-1) : all[at + (event.key === 'ArrowUp' ? -1 : 1)];
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
  };

  let body: ReactNode;
  if (state === 'loading') body = <TimelineSkeleton />;
  else if (state === 'error') {
    body = (
      <div className="empty" role="alert">
        <h3>Couldn’t load this conversation</h3>
        <p>{view.connection === 'trouble' ? 'ThreadBuz is having trouble. It opens as soon as that’s over.' : 'Check your connection.'} Nothing you wrote was lost.</p>
        {props.onRetry ? <button type="button" className="btn" onClick={props.onRetry}>Try again</button> : null}
      </div>
    );
  } else {
    let previousDay = '';
    const replyTotal = inThread ? (props.replyTotal ?? messages.length - 1) : 0;
    body = messages.map((message, index) => {
      const day = dayKey(new Date(message.createdAt));
      const previous = messages[index - 1];
      const newDay = !inThread && day !== previousDay;
      previousDay = day;
      const isFirstUnread = message.id === firstUnreadId;
      const compact = !newDay && !isFirstUnread && previous !== undefined && previous.kind === 'user' && !previous.deletedAt && !message.deletedAt &&
        previous.senderId === message.senderId && previous.importedFrom === message.importedFrom && !previous.replyCount && !message.pinned && !message.saved &&
        Date.parse(message.createdAt) - Date.parse(previous.createdAt) < GROUP_WINDOW_MS;
      return (
        <div key={message.clientMessageId ?? message.id}>
          {newDay ? <div className="day" role="separator" aria-label={dayLabel(message.createdAt)}><span>{dayLabel(message.createdAt)}</span></div> : null}
          {inThread && index === 1 && replyTotal ? <div className="reply-count">{replyTotal} {replyTotal === 1 ? 'reply' : 'replies'}</div> : null}
          {isFirstUnread ? <div className="new-line" role="separator" aria-label="New messages">New</div> : null}
          <MessageItem
            message={message}
            author={authorOf(view, message)}
            repliers={message.replierIds.map((id) => view.memberById.get(id)).filter((person): person is Member => person !== undefined)}
            meId={view.me.userId}
            compact={compact}
            inThread={inThread}
            canPost={props.canPost}
            canRequestReview={props.canRequestReview}
            editor={editing?.id === message.id ? editing.editor : undefined}
            actions={props.actions}
            nameOf={(id) => personOf(view, id).displayName}
          />
        </div>
      );
    });
  }

  const showJump = state === 'ready' && (!atBottom || hasNewer) && messages.length > 0 && !inThread;
  return (
    <div className="timeline-wrap">
      <div ref={scroller} className="timeline" role="region" aria-label={props.label} tabIndex={0} onScroll={onScroll} onKeyDown={onKeyDown} aria-busy={state === 'loading' || props.loadingOlder}>
        <div ref={inner} className="timeline-inner">
          {props.header}
          {state === 'ready' && hasOlder ? (
            <div className="empty" style={{ padding: 14 }}>
              {props.loadingOlder ? <span className="spinner" aria-label="Loading older messages" /> : <button type="button" className="btn quiet" onClick={onLoadOlder}>{props.moreFailed ? 'Couldn’t load older messages. Try again' : 'Load older messages'}</button>}
            </div>
          ) : null}
          {state === 'ready' && !hasOlder ? props.intro : null}
          {body}
          {state === 'ready' && hasNewer ? (
            <div className="empty" style={{ padding: 14 }}>
              {props.loadingNewer ? <span className="spinner" aria-label="Loading newer messages" /> : <button type="button" className="btn quiet" onClick={onLoadNewer}>{props.moreFailed ? 'Couldn’t load newer messages. Try again' : 'Load newer messages'}</button>}
            </div>
          ) : null}
          {props.footer}
        </div>
      </div>
      {showJump ? (
        <button
          type="button"
          className="jump"
          onClick={() => {
            if (hasNewer) props.onJumpToLatest?.();
            else {
              stick.current = true;
              toBottom();
              reportSeen();
            }
          }}
        >
          <Icon as={ArrowDown} size={15} />
          Jump to latest
        </button>
      ) : null}
      <div className="sr-only" role="status" aria-live="polite">{announcement}</div>
    </div>
  );
}

function TimelineSkeleton() {
  return (
    <div role="status" aria-label="Loading messages">
      {[72, 48, 90, 60, 38].map((width, index) => (
        <div key={index} className="message" style={{ pointerEvents: 'none' }}>
          <span className="skeleton" style={{ width: 39, height: 39 }} />
          <div className="body">
            <div className="skeleton" style={{ width: 130, height: 13, marginTop: 4 }} />
            <div className="skeleton" style={{ width: `${width}%`, height: 14, marginTop: 10 }} />
          </div>
        </div>
      ))}
    </div>
  );
}
