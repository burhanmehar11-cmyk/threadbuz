import { useSyncExternalStore } from 'react';

/**
 * Movement on the public pages. It only starts where the visitor's device allows it, everything can be read without it, and
 * one button stops all of it. The style sheets decide what moves. This file only says when.
 */
const calm = '(prefers-reduced-motion: reduce)';
const listeners = new Set<() => void>();
const isPaused = () => document.documentElement.hasAttribute('data-paused');
export function setPaused(paused: boolean) {
  document.documentElement.toggleAttribute('data-paused', paused);
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const usePaused = () => useSyncExternalStore(subscribe, isPaused, () => false);

/** Scenes further down wait for the visitor and then play once. Without this, or before it runs, they are simply there. */
export function startScenes() {
  const scenes = document.querySelectorAll<HTMLElement>('[data-scene]');
  if (!scenes.length || matchMedia(calm).matches) return;
  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      target.setAttribute('data-seen', '');
    }
  }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 });
  // What is already on the screen stays as it is.
  for (const scene of scenes) if (scene.getBoundingClientRect().top < innerHeight) scene.setAttribute('data-seen', '');
  document.documentElement.dataset.motion = 'on';
  for (const scene of scenes) seen.observe(scene);
}

/** Lets surfaces answer to the pointer: a light under it, and a little depth in the opening picture. */
export function followPointer() {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches || matchMedia(calm).matches) return;
  let waiting = false;
  document.addEventListener('pointermove', ({ target, clientX, clientY }) => {
    if (waiting || !(target instanceof Element)) return;
    const surface = target.closest<HTMLElement>('[data-glow]');
    if (!surface) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      const box = surface.getBoundingClientRect();
      surface.style.setProperty('--x', `${Math.round(clientX - box.left)}px`);
      surface.style.setProperty('--y', `${Math.round(clientY - box.top)}px`);
      surface.style.setProperty('--dx', ((clientX - box.left) / box.width - 0.5).toFixed(3));
      surface.style.setProperty('--dy', ((clientY - box.top) / box.height - 0.5).toFixed(3));
    });
  }, { passive: true });
}
