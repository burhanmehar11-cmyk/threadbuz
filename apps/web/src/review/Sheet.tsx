import { useEffect, useState, type CSSProperties } from 'react';

export interface SheetPicture {
  src: string;
  width: number;
  height: number;
  alt: string;
}
interface SheetProps {
  picture: SheetPicture | null;
  caption: string;
  /** Whether the picture is on screen. Nobody should decide on one they never saw. */
  onSeen?: (seen: boolean) => void;
}

/**
 * The work itself: one picture, one caption and nothing else. The client's page and the team's preview both draw it with
 * this component. Links in a caption stay plain text, because what a link leads to can change after the approval.
 */
export function Sheet({ picture, caption, onSeen }: SheetProps) {
  return (
    <div className="sheet">
      {picture ? <Artwork key={picture.src} {...picture} onSeen={onSeen} /> : null}
      {caption ? <p className="sheet-words" dir="auto">{caption}</p> : null}
    </div>
  );
}

function Artwork({ src, width, height, alt, onSeen }: SheetPicture & Pick<SheetProps, 'onSeen'>) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => onSeen?.(state === 'ready'), [state, onSeen]);
  return (
    <div className="sheet-art" aria-busy={state === 'loading'}>
      {state === 'failed' ? (
        <div className="sheet-missing" role="alert">
          <p>The picture couldn’t be loaded.</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setState('loading');
              setAttempt(attempt + 1);
            }}
          >
            Load it again
          </button>
        </div>
      ) : (
        <a href={src} target="_blank" rel="noreferrer" title="Open the picture in full size">
          <img key={attempt} src={src} alt={alt} width={width} height={height} style={{ '--wide': width, '--shape': width / height } as CSSProperties} decoding="async" onLoad={() => setState('ready')} onError={() => setState('failed')} />
        </a>
      )}
    </div>
  );
}
