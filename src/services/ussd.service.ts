import { and, eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { ussdChannels } from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import { buildUssdQrPayload, renderUssdString } from "../lib/ussd.js";
import {
  createUssdChannelSchema,
  updateUssdChannelSchema,
  type CreateUssdChannelInput,
  type UpdateUssdChannelInput,
} from "../config/schemas/index.js";

export const ussdService = {
  async list(db: DbExecutor, tenantId: string, activeOnly = false) {
    const conditions = [eq(ussdChannels.tenantId, tenantId)];
    if (activeOnly) conditions.push(eq(ussdChannels.isActive, true));

    return db
      .select()
      .from(ussdChannels)
      .where(and(...conditions));
  },

  async create(
    db: DbExecutor,
    tenantId: string,
    rawInput: CreateUssdChannelInput,
  ) {
    const input = createUssdChannelSchema.parse(rawInput);

    return firstRow(
      await db
        .insert(ussdChannels)
        .values({
          tenantId,
          label: input.label,
          recipientType: input.recipientType,
          recipientValue: input.recipientValue,
          accountName: input.accountName,
          ussdTemplate: input.ussdTemplate,
          isActive: input.isActive,
        })
        .returning(),
      "USSD Channel",
    );
  },

  async update(
    db: DbExecutor,
    tenantId: string,
    channelId: string,
    rawInput: UpdateUssdChannelInput,
  ) {
    const input = updateUssdChannelSchema.parse(rawInput);

    return firstRow(
      await db
        .update(ussdChannels)
        .set({ ...input, updatedAt: new Date() })
        .where(
          and(
            eq(ussdChannels.tenantId, tenantId),
            eq(ussdChannels.id, channelId),
          ),
        )
        .returning(),
      "USSD Channel",
    );
  },

  async buildPreview(
    db: DbExecutor,
    tenantId: string,
    channelId: string,
    amountRwf: number,
  ) {
    const channel = await db.query.ussdChannels.findFirst({
      where: and(
        eq(ussdChannels.tenantId, tenantId),
        eq(ussdChannels.id, channelId),
        eq(ussdChannels.isActive, true),
      ),
    });
    if (!channel) throw AppError.notFound("Active USSD Channel");

    const rawUssdString = renderUssdString({
      template: channel.ussdTemplate,
      recipientType: channel.recipientType as "merchant_code" | "phone_number",
      recipientValue: channel.recipientValue,
      amountRwf,
    });

    return {
      channelId: channel.id,
      label: channel.label,
      accountName: channel.accountName,
      rawUssdString,
      qrPayload: buildUssdQrPayload(rawUssdString),
    };
  },
};
