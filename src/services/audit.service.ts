import { desc, eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { auditLogs } from "../db/schema.js";
import type { AuditAction } from "../config/schemas/index.js";

export interface WriteAuditInput {
  tenantId: string;
  actorUserId?: string | null;
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

export const auditService = {
  async log(db: DbExecutor, input: WriteAuditInput) {
    const [entry] = await db
      .insert(auditLogs)
      .values({
        tenantId: input.tenantId,
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadata: input.metadata ?? {},
      })
      .returning();
    return entry;
  },

  async listRecent(db: DbExecutor, tenantId: string, limit = 100) {
    return db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, tenantId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(Math.min(limit, 500));
  },
};
