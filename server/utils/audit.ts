import type { DbClient } from '../db/client.js';

export interface AuditParams {
  userId?: number | null;
  userName: string;
  action: string;
  module: string;
  entityType?: string | null;
  entityId?: string | number | null;
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

export async function logAudit(db: DbClient, params: AuditParams): Promise<void> {
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO audit_logs (
      user_id, user_name, action, module, entity_type, entity_id, details_json, ip_address, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params.userId ?? null,
    params.userName,
    params.action,
    params.module,
    params.entityType ?? null,
    params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
    params.details ? JSON.stringify(params.details) : null,
    params.ipAddress ?? null,
    now,
  );
}
