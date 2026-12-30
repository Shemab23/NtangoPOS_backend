import { and, count, eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { branches } from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import {
  createBranchSchema,
  updateBranchSchema,
  closeBranchSchema,
  type CreateBranchInput,
  type UpdateBranchInput,
  type CloseBranchInput,
} from "../config/schemas/index.js";
import { flagService } from "./flag.service.js";
import { auditService } from "./audit.service.js";

export const branchService = {
  async list(db: DbExecutor, tenantId: string) {
    return db
      .select()
      .from(branches)
      .where(eq(branches.tenantId, tenantId))
      .orderBy(branches.createdAt);
  },

  async getActiveBranch(db: DbExecutor, tenantId: string, branchId: string) {
    const branch = await db.query.branches.findFirst({
      where: and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)),
    });
    if (!branch) throw AppError.notFound("Branch");
    if (branch.status === "closed") {
      throw AppError.forbidden(
        "BRANCH_CLOSED",
        "Closed branches are read-only",
      );
    }
    return branch;
  },

  async create(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    rawInput: CreateBranchInput,
  ) {
    const input = createBranchSchema.parse(rawInput);

    const countRows = await db
      .select({ value: count() })
      .from(branches)
      .where(
        and(eq(branches.tenantId, tenantId), eq(branches.status, "active")),
      );
    const activeCount = countRows[0]?.value ?? 0;

    await flagService.assertWithinBranchLimit(db, tenantId, activeCount);

    const created = firstRow(
      await db
        .insert(branches)
        .values({
          tenantId,
          name: input.name,
          location: input.location ?? null,
          status: "active",
        })
        .returning(),
      "Branch",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "branch.created",
      entityType: "branch",
      entityId: created.id,
      metadata: { name: created.name },
    });

    return created;
  },

  async update(
    db: DbExecutor,
    tenantId: string,
    branchId: string,
    rawInput: UpdateBranchInput,
  ) {
    const input = updateBranchSchema.parse(rawInput);
    await this.getActiveBranch(db, tenantId, branchId);

    return firstRow(
      await db
        .update(branches)
        .set({ ...input, updatedAt: new Date() })
        .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)))
        .returning(),
      "Branch",
    );
  },

  async close(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    rawInput: CloseBranchInput,
  ) {
    const input = closeBranchSchema.parse(rawInput);
    const branch = await this.getActiveBranch(db, tenantId, input.branchId);

    const closed = firstRow(
      await db
        .update(branches)
        .set({ status: "closed", updatedAt: new Date() })
        .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branch.id)))
        .returning(),
      "Branch",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "branch.closed",
      entityType: "branch",
      entityId: closed.id,
      metadata: { name: closed.name },
    });

    return closed;
  },
};
