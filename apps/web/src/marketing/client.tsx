import '../../../../brand/tokens.css';
import './styles/site.css';
import { createElement, useEffect, type ReactNode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import type { RouteKey } from '@threadbuz/contracts';
import { track, trackClicks } from './analytics/track.ts';
import { ISLANDS, type Loader } from './islands.ts';
import { followPointer, startScenes } from './motion.ts';
import { checkSession } from './session.ts';

/** True only in a build for this machine with MARKETING_ANALYTICS=test. Every other build drops what depends on it. */
declare const __ANALYTICS_TEST__: boolean;

const page = document.body.dataset;
const route = page.route as RouteKey;

/** Marks a part as usable once its handlers are attached. Adds nothing to the page. */
function Ready({ node, children }: { node: HTMLElement; children: ReactNode }) {
  useEffect(() => node.setAttribute('data-ready', 'true'), [node]);
  return children;
}

async function start(node: HTMLElement) {
  const name = node.dataset.island!;
  const load = __ANALYTICS_TEST__ && name === 'Events' ? () => import('./analytics/Events.tsx').then((file) => file.Events) : (ISLANDS as Record<string, unknown>)[name];
  const component = await (load as Loader)();
  hydrateRoot(node, <Ready node={node}>{createElement(component, JSON.parse(node.dataset.props!) as object)}</Ready>);
}

function startIslands() {
  const nearby = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      nearby.unobserve(target);
      void start(target as HTMLElement);
    }
  }, { rootMargin: '400px 0px' });
  for (const node of document.querySelectorAll<HTMLElement>('[data-island]')) {
    if (node.dataset.when === 'visible') nearby.observe(node);
    else void start(node);
  }
}

/** The first answer is open in the HTML. On a phone it would push the other questions away, so it starts closed there. */
if (matchMedia('(max-width: 767px)').matches) document.querySelector('.faq details[open]')?.removeAttribute('open');

if (__ANALYTICS_TEST__) (await import('./analytics/recorder.ts')).startRecorder();

const countView = () => {
  if (route !== 'missing') track({ name: 'marketing_view', route });
};
countView();
// Coming back with the browser's own copy of the page is a new visit to it.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) countView();
});
trackClicks(route);
startScenes();
followPointer();
startIslands();
if (page.signin === 'true') void checkSession();
