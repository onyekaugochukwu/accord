import { db } from './db.js';
import { newId, now } from './util.js';

export function audit(input: {
  workspaceId: string;
  actorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
}): void {
  db.prepare(
    'INSERT INTO audit_log (id,workspace_id,actor_id,action,target_type,target_id,detail,created_at) VALUES (?,?,?,?,?,?,?,?)',
  ).run(
    newId(),
    input.workspaceId,
    input.actorId ?? null,
    input.action,
    input.targetType ?? null,
    input.targetId ?? null,
    JSON.stringify(input.detail ?? {}),
    now(),
  );
}
