import { useEffect, useRef, useState, type CSSProperties } from 'react';
import ayaan from '../../marketing/art/people/ayaan-tall.webp?no-inline';
import maya from '../../marketing/art/people/maya-tall.webp?no-inline';
import zoe from '../../marketing/art/people/zoe-tall.webp?no-inline';
import { Hash, Icon } from '../../ui/Icon.tsx';

/** When the picture first appeared. The next page of the same visit continues it instead of starting over. */
let began = 0;

const Tile = ({ name, face }: { name: string; face: string }) => (
  <p className={`scene-tile ${name.toLowerCase()}`}><img src={face} width={320} height={400} alt="" /></p>
);

/**
 * Beside every account page: three people agree on a day, with nothing in it that ThreadBuz can't do. It plays once, in less
 * than five seconds, and then rests. It is a picture, so screen readers skip it.
 */
export function Scene() {
  const scene = useRef<HTMLDivElement>(null);
  const [from] = useState(() => (began ? began - performance.now() : 0));
  useEffect(() => {
    began ||= performance.now();
    if (!matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches) return;
    // The people lean a little towards the pointer.
    let frame = 0;
    const lean = ({ clientX, clientY }: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        scene.current?.style.setProperty('--dx', (clientX / innerWidth - 0.5).toFixed(3));
        scene.current?.style.setProperty('--dy', (clientY / innerHeight - 0.5).toFixed(3));
      });
    };
    addEventListener('pointermove', lean, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', lean);
    };
  }, []);
  return (
    <div className="scene" ref={scene} style={{ '--from': `${from}ms` } as CSSProperties} aria-hidden="true">
      <i className="scene-glow" />
      <div className="scene-stage">
        <p className="scene-room"><Icon as={Hash} size={16} />sola-launch<b>3</b></p>
        <Tile name="Maya" face={maya} />
        <p className="scene-note one"><b>Maya</b>Can we confirm the launch day?</p>
        <Tile name="Ayaan" face={ayaan} />
        <p className="scene-note two"><b>Ayaan</b>Friday works.</p>
        <Tile name="Zoe" face={zoe} />
        <p className="scene-note three"><span className="scene-dots"><i /><i /><i /></span><span className="scene-said"><b>Zoe</b>Then it’s settled 🎉</span></p>
      </div>
      <div className="scene-words"><p><span>Team chat.</span> <span>Clear decisions.</span></p><small>Sample conversation</small></div>
    </div>
  );
}
