import type { FileRef } from '@threadbuz/contracts';
import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { fileSize, useFileUrl } from '../lib/files.ts';
import { when } from '../lib/time.ts';
import { personOf, useWorkspaceView } from '../lib/view.ts';
import { Avatar } from '../ui/Avatar.tsx';
import { IconButton } from '../ui/Button.tsx';
import { ArrowLeft, ArrowRight, Download, Icon, MessageSquare, X, ZoomIn, ZoomOut } from '../ui/Icon.tsx';
import { useModal } from '../ui/modal.ts';

/** A picture with who shared it. */
export interface Shot {
  file: FileRef;
  senderId: string;
  at: string;
}
interface LightboxProps {
  shots: readonly Shot[];
  start: number;
  onClose: () => void;
  /** Goes to the message the picture came with. */
  onShow?: ((index: number) => void) | undefined;
}

/** Pictures as large as the window allows, and on request in their real size. */
export function Lightbox({ shots, start, onClose, onShow }: LightboxProps) {
  const view = useWorkspaceView();
  const url = useFileUrl();
  const modal = useModal(onClose);
  const [index, setIndex] = useState(start);
  const [real, setReal] = useState(false);
  const { file, senderId, at } = shots[index]!;
  const author = personOf(view, senderId);
  const several = shots.length > 1;
  const go = (step: number) => {
    setReal(false);
    setIndex((index + step + shots.length) % shots.length);
  };
  return (
    <dialog
      {...modal}
      className="lightbox"
      aria-label={file.name}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        // In real size the arrows move across the picture.
        if (!step || !several || real) return;
        event.preventDefault();
        go(step);
      }}
    >
      <header>
        <Avatar id={senderId} name={author.displayName} src={author.avatar} size={36} />
        <div className="facts">
          <span className="truncate"><b>{author.displayName}</b> <small>{when(at)}</small></span>
          <small className="truncate" title={file.name}>{file.name} · {file.width} × {file.height} · {fileSize(file.bytes)}</small>
        </div>
        <span className="push" />
        {onShow ? <IconButton icon={MessageSquare} label="Show in conversation" onClick={() => onShow(index)} /> : null}
        <IconButton icon={real ? ZoomOut : ZoomIn} label={real ? 'Fit to window' : 'Real size'} aria-pressed={real} onClick={() => setReal(!real)} />
        <a className="icon-btn" href={url(file.id, 'save')} download={file.name} aria-label="Download" title="Download"><Icon as={Download} /></a>
        <IconButton icon={X} label="Close" data-autofocus onClick={onClose} />
      </header>
      <Stage key={file.id} file={file} real={real} onReal={setReal} onClose={onClose} />
      {several ? (
        <footer>
          <IconButton icon={ArrowLeft} label="Previous picture" onClick={() => go(-1)} />
          <span role="status">{index + 1} of {shots.length}</span>
          <IconButton icon={ArrowRight} label="Next picture" onClick={() => go(1)} />
        </footer>
      ) : null}
    </dialog>
  );
}

function Stage({ file, real, onReal, onClose }: { file: FileRef; real: boolean; onReal: (real: boolean) => void; onClose: () => void }) {
  const url = useFileUrl();
  const stage = useRef<HTMLDivElement>(null);
  /** The place in the picture that was clicked, from 0 to 1 in both directions. */
  const spot = useRef({ x: 0.5, y: 0.5 });
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  useLayoutEffect(() => {
    const box = stage.current;
    const picture = box?.querySelector('img');
    if (!real || !box || !picture) return;
    box.scrollTo({ left: spot.current.x * picture.offsetWidth - box.clientWidth / 2, top: spot.current.y * picture.offsetHeight - box.clientHeight / 2, behavior: 'instant' });
    spot.current = { x: 0.5, y: 0.5 };
    box.focus({ preventScroll: true });
  }, [real]);
  const onClick = (event: MouseEvent) => {
    if (!(event.target instanceof HTMLImageElement)) return onClose();
    const { left, top, width, height } = event.target.getBoundingClientRect();
    spot.current = { x: (event.clientX - left) / width, y: (event.clientY - top) / height };
    onReal(!real);
  };
  // The small copy is already here. It fills the space until the whole picture has arrived.
  const look = { '--wide': file.width ?? 1200, '--shape': (file.width ?? 4) / (file.height ?? 3), ...(state === 'loading' ? { backgroundImage: `url("${url(file.id, 'preview')}")` } : {}) } as CSSProperties;
  return (
    <div className={`stage${real ? ' real' : ''}`} ref={stage} tabIndex={real ? 0 : -1} role="region" aria-label="Picture" onClick={onClick}>
      {state === 'failed' ? (
        <p role="alert">This picture can’t be shown. It may have been deleted.</p>
      ) : (
        <img src={url(file.id)} alt={file.name} style={look} width={file.width ?? undefined} height={file.height ?? undefined} aria-busy={state === 'loading'} onLoad={() => setState('ready')} onError={() => setState('failed')} />
      )}
    </div>
  );
}
