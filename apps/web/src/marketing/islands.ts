import type { ComponentType } from 'react';
import { Actions } from './components/Actions.tsx';
import { Header } from './components/Header.tsx';

/**
 * Everything that runs in the browser. Each has the name of its file, so a page loads and announces only what it shows.
 * The first two are on every page.
 */
export const ISLANDS = {
  Header: () => Promise.resolve(Header),
  Actions: () => Promise.resolve(Actions),
  HeroExample: () => import('./components/HeroExample.tsx').then((file) => file.HeroExample),
  Walkthrough: () => import('./components/Walkthrough.tsx').then((file) => file.Walkthrough),
  Boundary: () => import('./components/Boundary.tsx').then((file) => file.Boundary),
  Versions: () => import('./components/Versions.tsx').then((file) => file.Versions),
  Devices: () => import('./components/Devices.tsx').then((file) => file.Devices),
  ChannelsExample: () => import('./components/ChannelsExample.tsx').then((file) => file.ChannelsExample),
  ThreadExample: () => import('./components/ThreadExample.tsx').then((file) => file.ThreadExample),
  SearchExample: () => import('./components/SearchExample.tsx').then((file) => file.SearchExample),
  Demo: () => import('./demo/Demo.tsx').then((file) => file.Demo),
  PlanFit: () => import('./components/PlanFit.tsx').then((file) => file.PlanFit),
  Checklist: () => import('./components/Checklist.tsx').then((file) => file.Checklist),
  StatusCheck: () => import('./components/StatusCheck.tsx').then((file) => file.StatusCheck),
} satisfies Record<string, () => Promise<unknown>>;
export type IslandName = keyof typeof ISLANDS | 'Events';

export type Loader = () => Promise<ComponentType<object>>;
