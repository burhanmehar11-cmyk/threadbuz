import { sql, uuidv7, type Db } from '@threadbuz/db';
import type { Actor } from '../http/route.ts';

/** Records who did what, in the same transaction as the change. Never message text, addresses, codes or links. */
export const audit = (db: Db, actor: Actor, action: string, resource: string, resourceId: string, detail: Record<string, string | number | boolean | null> = {}): Promise<number> =>
  db.exec(sql`
    INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id, detail, request_id)
    VALUES (${uuidv7()}, ${actor.workspaceId}, 'staff', ${actor.userId}, ${action}, ${resource}, ${resourceId}, ${JSON.stringify(detail)}, ${actor.requestId})`);
