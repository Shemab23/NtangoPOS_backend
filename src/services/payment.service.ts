import { and, eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { paymentIntents, ussdChannels } from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import { buildUssdQrPayload, renderUssdString } from "../lib/ussd.js";
import {
  createPaymentIntentSchema,
  confirmPaymentIntentSchema,
  cancelPaymentIntentSchema,
  type CreatePaymentIntentInput,
  type ConfirmPaymentIntentInput,
  type CancelPaymentIntentInput,
} from "../config/schemas/index.js";
import { branchService } from "./branch.service.js";
import { auditService } from "./audit.service.js";

export const paymentService = {
  async createIntent(
    db: DbExecutor,
    tenantId: string,
    rawInput: CreatePaymentIntentInput,
  ) {
    const input = createPaymentIntentSchema.parse(rawInput);
    await branchService.getActiveBranch(db, tenantId, input.branchId);

    const existing = await db.query.paymentIntents.findFirst({
      where: and(
        eq(paymentIntents.tenantId, tenantId),
        eq(paymentIntents.id, input.id),
      ),
    });
    if (existing) {
      return {
        intent: existing,
        qrPayload: buildUssdQrPayload(existing.rawUssdString),
      };
    }

    const channel = await db.query.ussdChannels.findFirst({
      where: and(
        eq(ussdChannels.tenantId, tenantId),
        eq(ussdChannels.id, input.ussdChannelId),
        eq(ussdChannels.isActive, true),
      ),
    });
    if (!channel) throw AppError.notFound("Active USSD Channel");

    const rawUssdString = renderUssdString({
      template: channel.ussdTemplate,
      recipientType: channel.recipientType as "merchant_code" | "phone_number",
      recipientValue: channel.recipientValue,
      amountRwf: input.amountRwf,
    });

    const created = firstRow(
      await db
        .insert(paymentIntents)
        .values({
          id: input.id,
          tenantId,
          branchId: input.branchId,
          ussdChannelId: channel.id,
          channelLabelSnapshot: channel.label,
          recipientAccountNameSnapshot: channel.accountName,
          rawUssdString,
          amountRwf: input.amountRwf,
          status: "pending",
          deviceCreatedAt: new Date(input.deviceCreatedAt),
        })
        .returning(),
      "PaymentIntent",
    );

    return {
      intent: created,
      qrPayload: buildUssdQrPayload(rawUssdString),
    };
  },

  async confirmIntent(
    db: DbExecutor,
    tenantId: string,
    cashierId: string,
    rawInput: ConfirmPaymentIntentInput,
  ) {
    const input = confirmPaymentIntentSchema.parse(rawInput);

    const intent = await db.query.paymentIntents.findFirst({
      where: and(
        eq(paymentIntents.tenantId, tenantId),
        eq(paymentIntents.id, input.intentId),
      ),
    });

    if (!intent) throw AppError.notFound("PaymentIntent");

    if (intent.status === "cancelled") {
      throw AppError.conflict(
        "INTENT_CANCELLED",
        "Cancelled payment intents can never be confirmed",
      );
    }

    if (intent.status === "confirmed") {
      return intent;
    }

    const confirmed = firstRow(
      await db
        .update(paymentIntents)
        .set({
          status: "confirmed",
          payerName: input.payerName,
          saleId: input.saleId ?? intent.saleId,
          confirmedByUserId: cashierId,
          resolvedAt: new Date(),
        })
        .where(
          and(
            eq(paymentIntents.tenantId, tenantId),
            eq(paymentIntents.id, intent.id),
          ),
        )
        .returning(),
      "PaymentIntent",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId: cashierId,
      action: "payment.confirmed",
      entityType: "payment_intent",
      entityId: confirmed.id,
      metadata: {
        amountRwf: confirmed.amountRwf,
        payerName: confirmed.payerName,
        channel: confirmed.channelLabelSnapshot,
      },
    });

    return confirmed;
  },

  async cancelIntent(
    db: DbExecutor,
    tenantId: string,
    cashierId: string,
    rawInput: CancelPaymentIntentInput,
  ) {
    const input = cancelPaymentIntentSchema.parse(rawInput);

    const intent = await db.query.paymentIntents.findFirst({
      where: and(
        eq(paymentIntents.tenantId, tenantId),
        eq(paymentIntents.id, input.intentId),
      ),
    });

    if (!intent) throw AppError.notFound("PaymentIntent");

    if (intent.status === "confirmed") {
      throw AppError.conflict(
        "INTENT_ALREADY_CONFIRMED",
        "Confirmed payment intents cannot be cancelled",
      );
    }

    if (intent.status === "cancelled") {
      return intent;
    }

    const cancelled = firstRow(
      await db
        .update(paymentIntents)
        .set({
          status: "cancelled",
          cancelledReason: input.reason,
          resolvedAt: new Date(),
        })
        .where(
          and(
            eq(paymentIntents.tenantId, tenantId),
            eq(paymentIntents.id, intent.id),
          ),
        )
        .returning(),
      "PaymentIntent",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId: cashierId,
      action: "payment.cancelled",
      entityType: "payment_intent",
      entityId: cancelled.id,
      metadata: {
        amountRwf: cancelled.amountRwf,
        reason: input.reason,
      },
    });

    return cancelled;
  },
};
