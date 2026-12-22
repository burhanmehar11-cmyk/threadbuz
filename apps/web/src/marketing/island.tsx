import { createElement, type ComponentType } from 'react';
import type { IslandName } from './islands.ts';

/**
 * A part of the page that becomes interactive. Its HTML is complete from the start, and the browser takes over the same
 * component with the same props. `when="visible"` waits until the visitor comes near it.
 */
export function Island<P extends object>({ name, of, props, when = 'load', className }: {
  name: IslandName;
  of: ComponentType<P>;
  props: P;
  when?: 'load' | 'visible';
  className?: string;
}) {
  return (
    <div data-island={name} data-when={when} data-props={JSON.stringify(props)} className={className}>
      {createElement(of, props)}
    </div>
  );
}
