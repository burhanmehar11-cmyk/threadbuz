import { createContext, use, type ReactNode } from 'react';

/** Shows a message that stands behind a link. Only the live app can. */
export interface SharedMessages {
  workspaceId: string;
  show: (messageId: string) => ReactNode;
}
export const SharedContext = createContext<SharedMessages | null>(null);

const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** The first message of this workspace that a text links to. */
export function linkedMessage(body: string, workspaceId: string, origin = location.origin): string | null {
  if (!body.includes(origin)) return null;
  const escaped = `${origin}/w/${workspaceId}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${escaped}/c/${ID}(?:/t/${ID})?\\?m=(${ID})(?![\\w-])`).exec(body)?.[1] ?? null;
}
export function useShared(body: string): ReactNode {
  const shared = use(SharedContext);
  const id = shared ? linkedMessage(body, shared.workspaceId) : null;
  return id ? shared!.show(id) : null;
}
