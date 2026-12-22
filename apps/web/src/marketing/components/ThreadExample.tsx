import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Icon, X } from '../../ui/Icon.tsx';
import { AYAAN, MAYA, ZOE } from '../demo/sample.ts';
import { Artwork, Avatar, ChannelTitle, Message } from './frame.tsx';

export function ThreadExample() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(false);
  // On a phone the thread replaces the channel, so the focus has to come along, there and back.
  useLayoutEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
    else if (wasOpen.current) toggle.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div
      className={open ? 'frame thread-example open' : 'frame thread-example'}
      role="group"
      aria-label="Sample channel with a thread"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) close();
      }}
    >
      <div className="frame-main">
        <div className="frame-head"><p className="frame-title"><ChannelTitle /></p></div>
        <div className="panel">
          <Message note={MAYA}>
            <Artwork eager />
            <button ref={toggle} type="button" className="reply-toggle" aria-expanded={open} aria-controls="sample-thread" onClick={() => (open ? close() : setOpen(true))}>
              <Avatar who="ayaan" /><Avatar who="zoe" />2 replies
            </button>
          </Message>
        </div>
      </div>
      <div className="frame-main thread-side" id="sample-thread" hidden={!open}>
        <div className="frame-head">
          <h2 className="frame-title" ref={heading} tabIndex={-1}>Thread</h2>
          <button type="button" className="text-button" onClick={close}>
            <span className="wide-only"><Icon as={X} size={18} />Close thread</span>
            <span className="phone-only"><Icon as={ArrowLeft} size={16} />Back to channel</span>
          </button>
        </div>
        <div className="panel"><Message note={AYAAN} /><Message note={ZOE} /></div>
      </div>
    </div>
  );
}
