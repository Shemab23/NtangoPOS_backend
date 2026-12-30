import { z } from "zod";
import { uuidSchema } from "./shared";

export const branchStatusSchema = z.enum(["active", "closed"]);

export const createBranchSchema = z.object({
  name: z.string().trim().min(2, "Branch name is required").max(120),
  location: z.string().trim().max(200).nullable().optional(),
});

export const updateBranchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  location: z.string().trim().max(200).nullable().optional(),
});

// Closing a branch makes it permanently read-only in history (no deletion)
export const closeBranchSchema = z.object({
  branchId: uuidSchema,
  confirmClose: z.literal(true, {
    message: "You must explicitly confirm closing this branch",
  }),
});

export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;
export type CloseBranchInput = z.infer<typeof closeBranchSchema>;
