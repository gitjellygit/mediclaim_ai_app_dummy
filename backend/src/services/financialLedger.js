import { moneyCents, moneyFromCents } from "../utils/money.js";

function eventDate(result, fallback = new Date()) {
  const raw = String(result?.paymentDate || "").trim();
  if (/^\d{8}$/.test(raw)) {
    const date = new Date(`${raw.slice(0,4)}-${raw.slice(4,6)}-${raw.slice(6,8)}T00:00:00.000Z`);
    if (!Number.isNaN(date.getTime())) return date;
  }
  const parsed = raw ? new Date(raw) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : fallback;
}

export function classifyRemittanceFinancialEvent(result = {}) {
  const explicit = String(result.financialEventType || "").toUpperCase();
  // CLP status 22 is a reversal even when a payer supplies a positive magnitude.
  if (String(result.claimStatusCode || "").trim() === "22") return "REVERSAL";
  if (["PAYMENT", "REVERSAL", "REPLACEMENT"].includes(explicit)) return explicit;

  const paid = Number(result.paidAmount);
  if (Number.isFinite(paid) && paid < 0) return "REVERSAL";
  if (result.replacesTransactionId) return "REPLACEMENT";
  return "PAYMENT";
}

function reviewRequired(message) {
  const error = new Error(message);
  error.code = "FINANCIAL_LEDGER_CONFLICT";
  return error;
}

const CASH_TYPES = ["PAYMENT", "REVERSAL", "REPLACEMENT"];

async function claimCash(tx, organizationId, claimId) {
  const aggregate = await tx.financialEvent.aggregate({
    where: { organizationId, claimId, eventType: { in: CASH_TYPES } },
    _sum: { amount: true }
  });
  return moneyCents(aggregate._sum.amount ?? 0, { allowNegative: true });
}

// Call inside the same transaction as posting. Never synthesize an opening balance.
export async function assertLedgerBalance(tx, { organizationId, claimId, paidAmount }) {
  const recorded = moneyCents(paidAmount ?? 0, { allowNegative: true });
  const ledger = await claimCash(tx, organizationId, claimId);
  if (recorded !== ledger) throw reviewRequired("Existing claim balance does not match ledger");
  return Number(moneyFromCents(ledger));
}

async function validateCorrection(tx, { organizationId, claimId, result, eventType, claimAmountCents, sourceTransactionId }) {
  if (eventType === "PAYMENT") {
    if (result.replacesTransactionId) throw reviewRequired("Payment cannot carry correction correlation");
    return;
  }
  const priorId = String(result.replacesTransactionId || "").trim();
  if (!priorId || priorId === sourceTransactionId) throw reviewRequired("Correction requires explicit original transaction correlation");
  const prior = await tx.financialEvent.findFirst({
    where: { organizationId, sourceEventKey: priorId + ":CLAIM:" + claimId }
  });
  if (!prior || prior.claimId !== claimId || !["PAYMENT", "REPLACEMENT"].includes(prior.eventType)) {
    throw reviewRequired("Original payment not found for this claim");
  }
  const related = await tx.financialEvent.findMany({
    where: { organizationId, claimId, eventType: { in: ["REVERSAL", "REPLACEMENT"] } }
  });
  const linked = related.filter(event => event.metadata?.replacesTransactionId === priorId && event.sourceTransactionId !== sourceTransactionId);
  const original = moneyCents(prior.amount);
  if (original <= 0n) throw reviewRequired("Original payment must have positive cash");
  if (eventType === "REVERSAL") {
    // Only full, explicitly linked offsets are supported. Partial reversals need review.
    if (claimAmountCents !== -original || linked.length) throw reviewRequired("Reversal must offset the original payment exactly and only once");
  } else {
    if (!linked.some(event => event.eventType === "REVERSAL" && moneyCents(event.amount, { allowNegative: true }) === -original) ||
        linked.some(event => event.eventType === "REPLACEMENT")) {
      throw reviewRequired("Replacement requires one prior full reversal and no previous replacement");
    }
  }
}

function signedClaimAmount(result, eventType) {
  const cents = moneyCents(result?.paidAmount, { allowNegative: true });
  if (eventType === "REVERSAL") {
    return cents > 0n ? -cents : cents;
  }
  if (cents < 0n) throw reviewRequired("Negative payment must be a correlated reversal");
  return cents;
}

async function createEventOnce(tx, data) {
  const existing = await tx.financialEvent.findFirst({
    where: {
      organizationId: data.organizationId,
      sourceEventKey: data.sourceEventKey
    }
  });
  if (existing) {
    if (existing.claimId !== data.claimId || existing.sourceTransactionId !== data.sourceTransactionId ||
        (existing.metadata?.paymentReference || null) !== (data.metadata?.paymentReference || null) ||
        (existing.metadata?.claimStatusCode || null) !== (data.metadata?.claimStatusCode || null) ||
        existing.eventType !== data.eventType || moneyCents(existing.amount, { allowNegative: true }) !== moneyCents(data.amount, { allowNegative: true }) || (existing.metadata?.replacesTransactionId || null) !== (data.metadata?.replacesTransactionId || null)) {
      const error = new Error("Conflicting financial event replay requires review");
      error.code = "FINANCIAL_LEDGER_CONFLICT";
      throw error;
    }
    return { event: existing, created: false };
  }

  const event = await tx.financialEvent.create({ data });
  return { event, created: true };
}

export async function postEraFinancialEvents(
  tx,
  {
    organizationId,
    claimId,
    result,
    now = new Date()
  }
) {
  const sourceTransactionId = String(result?.transactionId || "").trim();
  if (!sourceTransactionId) {
    const error = new Error("ERA transaction ID is required for financial ledger posting");
    error.code = "FINANCIAL_LEDGER_SOURCE_REQUIRED";
    throw error;
  }

  // Validate every amount before performing writes. Unknown is not zero.
  const eventType = classifyRemittanceFinancialEvent(result);
  const explicit = String(result.financialEventType || "").toUpperCase();
  if (explicit && explicit !== eventType) throw reviewRequired("Conflicting ERA financial event classification");
  if (explicit && !["PAYMENT", "REVERSAL", "REPLACEMENT"].includes(explicit)) throw reviewRequired("Unknown ERA financial event classification");
  if (eventType === "PAYMENT" && result.replacesTransactionId) throw reviewRequired("Payment cannot carry correction correlation");
  const claimAmountCents = signedClaimAmount(result, eventType);
  for (const adjustment of result.providerAdjustments || []) {
    moneyCents(adjustment?.amount, { allowNegative: true });
  }

  const priorEvent = await tx.financialEvent.findFirst({
    where: { organizationId, sourceEventKey: sourceTransactionId + ":CLAIM:" + claimId }
  });
  if (!priorEvent) {
    await validateCorrection(tx, { organizationId, claimId, result, eventType, claimAmountCents, sourceTransactionId });
  }

  const batch = await tx.paymentBatch.upsert({
    where: {
      organizationId_sourceTransactionId: {
        organizationId,
        sourceTransactionId
      }
    },
    update: {},
    create: {
      organizationId,
      sourceTransactionId,
      controlNumber: result.controlNumber || null,
      paymentReference: result.paymentReference || null,
      paymentMethod: result.paymentMethod || null,
      paymentDate: result.paymentDate || null,
      payerName: result.payerName || null,
      payeeNpi: result.payeeNpi || null,
      sourcePayload: {
        transactionType: result.transactionType || "835",
        testMode: result.testMode === true
      }
    }
  });

  const claimPosting = await createEventOnce(tx, {
    organizationId,
    claimId,
    paymentBatchId: batch.id,
    eventType,
    amount: moneyFromCents(claimAmountCents),
    sourceTransactionId,
    sourceEventKey: `${sourceTransactionId}:CLAIM:${claimId}`,
    occurredAt: eventDate(result, now),
    metadata: {
      paymentReference: result.paymentReference || null,
      replacesTransactionId: result.replacesTransactionId || null,
      claimStatusCode: result.claimStatusCode || null
    }
  });

  const providerEvents = [];
  for (const [index, adjustment] of (result.providerAdjustments || []).entries()) {
    const amount = moneyCents(adjustment?.amount, { allowNegative: true });
    const key = [
      sourceTransactionId,
      "PLB",
      index,
      adjustment?.reasonCode || "UNKNOWN",
      adjustment?.reference || "NOREF"
    ].join(":");

    const posted = await createEventOnce(tx, {
      organizationId,
      claimId: null,
      paymentBatchId: batch.id,
      eventType: "PROVIDER_ADJUSTMENT",
      amount: moneyFromCents(amount),
      sourceTransactionId,
      sourceEventKey: key,
      occurredAt: eventDate(result, now),
      metadata: {
        reasonCode: adjustment?.reasonCode || null,
        reference: adjustment?.reference || null,
        description: adjustment?.description || null,
        payerStated: true
      }
    });
    providerEvents.push(posted.event);
  }

  const cumulative = await claimCash(tx, organizationId, claimId);

  return {
    paymentBatch: batch,
    claimEvent: claimPosting.event,
    claimEventCreated: claimPosting.created,
    providerEvents,
    cumulativeClaimPaidAmount: Number(moneyFromCents(cumulative))
  };
}

/** Preserve the original shortfall and credit only newly evidenced payer cash. */
export function subsequentRecoveryUpdate(recovery, currentPaid, newPaid, now = new Date()) {
  if (!recovery || !["OPEN", "REVIEWING", "DISPUTE_PREPARED", "DISPUTE_SUBMITTED"].includes(recovery.status)) {
    throw reviewRequired("Subsequent ERA requires an active, reconciled recovery case");
  }
  const expected = moneyCents(recovery.expectedPayerPayment);
  const prior = moneyCents(currentPaid);
  const next = moneyCents(newPaid);
  const original = moneyCents(recovery.varianceAmount);
  const recovered = moneyCents(recovery.recoveredAmount);
  if (moneyCents(recovery.actualPaidAmount) !== prior ||
      expected - prior !== original - recovered || next <= prior ||
      recovered > original || prior >= expected) {
    throw reviewRequired("Recovery amounts do not reconcile to existing payer cash");
  }
  const remaining = expected > next ? expected - next : 0n;
  const credit = original - remaining;
  return {
    actualPaidAmount: moneyFromCents(next),
    recoveredAmount: moneyFromCents(credit),
    status: remaining === 0n ? "RECOVERED" : recovery.status,
    resolvedAt: remaining === 0n ? now : null
  };
}
