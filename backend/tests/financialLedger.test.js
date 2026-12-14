import test from "node:test";
import assert from "node:assert/strict";
import {
  assertLedgerBalance,
  subsequentRecoveryUpdate,
  classifyRemittanceFinancialEvent,
  postEraFinancialEvents
} from "../src/services/financialLedger.js";

function fakeTx() {
  const batches = [];
  const events = [];

  return {
    _events: events,
    paymentBatch: {
      async upsert({ where, create }) {
        const key = where.organizationId_sourceTransactionId;
        let found = batches.find(
          (item) =>
            item.organizationId === key.organizationId &&
            item.sourceTransactionId === key.sourceTransactionId
        );
        if (!found) {
          found = { id: `batch-${batches.length + 1}`, ...create };
          batches.push(found);
        }
        return found;
      }
    },
    financialEvent: {
      async findFirst({ where }) {
        return events.find(
          (item) =>
            item.organizationId === where.organizationId &&
            item.sourceEventKey === where.sourceEventKey
        ) || null;
      },
      async findMany({ where }) {
        return events.filter(item => item.organizationId === where.organizationId && item.claimId === where.claimId && where.eventType.in.includes(item.eventType));
      },
      async create({ data }) {
        const item = { id: `event-${events.length + 1}`, ...data };
        events.push(item);
        return item;
      },
      async aggregate({ where }) {
        const sum = events
          .filter(
            (item) =>
              item.organizationId === where.organizationId &&
              item.claimId === where.claimId &&
              where.eventType.in.includes(item.eventType)
          )
          .reduce((total, item) => total + Number(item.amount), 0);
        return { _sum: { amount: sum } };
      }
    }
  };
}

test("#044 partial payments append and cumulative payer cash is preserved", async () => {
  const tx = fakeTx();

  const first = await postEraFinancialEvents(tx, {
    organizationId: "org-1",
    claimId: "claim-1",
    result: {
      transactionId: "ERA-1",
      paidAmount: 60,
      paymentReference: "EFT-1"
    }
  });
  const second = await postEraFinancialEvents(tx, {
    organizationId: "org-1",
    claimId: "claim-1",
    result: {
      transactionId: "ERA-2",
      paidAmount: 40,
      paymentReference: "EFT-2"
    }
  });

  assert.equal(first.cumulativeClaimPaidAmount, 60);
  assert.equal(second.cumulativeClaimPaidAmount, 100);
  assert.equal(tx._events.filter((event) => event.claimId === "claim-1").length, 2);
});

test("#044 replay does not duplicate or erase financial events", async () => {
  const tx = fakeTx();
  const input = {
    organizationId: "org-1",
    claimId: "claim-1",
    result: {
      transactionId: "ERA-IDEMPOTENT",
      paidAmount: 80,
      paymentReference: "EFT-IDEMPOTENT"
    }
  };

  const first = await postEraFinancialEvents(tx, input);
  const replay = await postEraFinancialEvents(tx, input);

  assert.equal(first.claimEventCreated, true);
  assert.equal(replay.claimEventCreated, false);
  assert.equal(replay.cumulativeClaimPaidAmount, 80);
  assert.equal(tx._events.length, 1);
});

test("#044 reversal and corrected replacement remain traceable offsetting entries", async () => {
  const tx = fakeTx();

  await postEraFinancialEvents(tx, {
    organizationId: "org-1",
    claimId: "claim-1",
    result: { transactionId: "ERA-ORIGINAL", paidAmount: 100 }
  });
  const reversal = await postEraFinancialEvents(tx, {
    organizationId: "org-1",
    claimId: "claim-1",
    result: {
      transactionId: "ERA-REVERSAL",
      paidAmount: -100,
      financialEventType: "REVERSAL",
      replacesTransactionId: "ERA-ORIGINAL"
    }
  });
  const replacement = await postEraFinancialEvents(tx, {
    organizationId: "org-1",
    claimId: "claim-1",
    result: {
      transactionId: "ERA-REPLACEMENT",
      paidAmount: 90,
      financialEventType: "REPLACEMENT",
      replacesTransactionId: "ERA-ORIGINAL"
    }
  });

  assert.equal(reversal.cumulativeClaimPaidAmount, 0);
  assert.equal(replacement.cumulativeClaimPaidAmount, 90);
  assert.deepEqual(
    tx._events.map((event) => [event.eventType, Number(event.amount)]),
    [["PAYMENT", 100], ["REVERSAL", -100], ["REPLACEMENT", 90]]
  );
});

test("#043 provider-level PLB adjustments stay batch-level and do not change claim cash", async () => {
  const tx = fakeTx();
  const result = await postEraFinancialEvents(tx, {
    organizationId: "org-1",
    claimId: "claim-1",
    result: {
      transactionId: "ERA-PLB",
      paidAmount: 100,
      providerAdjustments: [
        {
          reasonCode: "L6",
          reference: "PLB-INTEREST",
          amount: 5,
          description: "Interest"
        },
        {
          reasonCode: "WO",
          reference: "PLB-TAKEBACK",
          amount: -10,
          description: "Takeback"
        }
      ]
    }
  });

  assert.equal(result.cumulativeClaimPaidAmount, 100);
  const providerEvents = tx._events.filter(
    (event) => event.eventType === "PROVIDER_ADJUSTMENT"
  );
  assert.equal(providerEvents.length, 2);
  assert.ok(providerEvents.every((event) => event.claimId === null));
  assert.deepEqual(providerEvents.map((event) => Number(event.amount)), [5, -10]);
});

test("#044 financial event classification is explicit for reversal and replacement", () => {
  assert.equal(classifyRemittanceFinancialEvent({ paidAmount: -20 }), "REVERSAL");
  assert.equal(
    classifyRemittanceFinancialEvent({
      paidAmount: 20,
      replacesTransactionId: "ERA-OLD"
    }),
    "REPLACEMENT"
  );
  assert.equal(classifyRemittanceFinancialEvent({ paidAmount: 20 }), "PAYMENT");
});


test("missing payer or PLB amount is rejected before any financial event is created", async () => {
  const tx = fakeTx();
  const input = { organizationId: "org-1", claimId: "claim-1" };
  await assert.rejects(postEraFinancialEvents(tx, {
    ...input, result: { transactionId: "MISSING", paidAmount: null }
  }), /Money value required/);
  await assert.rejects(postEraFinancialEvents(tx, {
    ...input, result: { transactionId: "MISSING-PLB", paidAmount: 10, providerAdjustments: [{ amount: null }] }
  }), /Money value required/);
  assert.equal(tx._events.length, 0);
});

test("conflicting replay is rejected instead of posting another claim payment", async () => {
  const tx = fakeTx();
  const input = { organizationId: "org-1", claimId: "claim-1" };
  await postEraFinancialEvents(tx, { ...input, result: { transactionId: "SAME", paidAmount: 10 } });
  await assert.rejects(postEraFinancialEvents(tx, {
    ...input, result: { transactionId: "SAME", paidAmount: 20 }
  }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  assert.equal(tx._events.length, 1);
});

test("corrections cannot post without a matching original and prior full reversal", async () => {
  const tx = fakeTx();
  const input = { organizationId: "org-1", claimId: "claim-1" };
  const post = result => postEraFinancialEvents(tx, { ...input, result });
  await post({ transactionId: "ORIGINAL", paidAmount: 100 });
  await assert.rejects(post({ transactionId: "UNLINKED", paidAmount: -100 }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  await assert.rejects(post({ transactionId: "WRONG", paidAmount: -100, replacesTransactionId: "UNKNOWN" }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  await assert.rejects(post({ transactionId: "EARLY", paidAmount: 90, replacesTransactionId: "ORIGINAL" }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  await assert.rejects(post({ transactionId: "PARTIAL", paidAmount: -50, replacesTransactionId: "ORIGINAL" }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  await post({ transactionId: "REVERSE", paidAmount: -100, replacesTransactionId: "ORIGINAL" });
  await assert.rejects(post({ transactionId: "REVERSE-AGAIN", paidAmount: -100, replacesTransactionId: "ORIGINAL" }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  await post({ transactionId: "CORRECTED", paidAmount: 90, replacesTransactionId: "ORIGINAL" });
  await assert.rejects(post({ transactionId: "CORRECTED-AGAIN", paidAmount: 95, replacesTransactionId: "ORIGINAL" }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  assert.equal(tx._events.length, 3);
  assert.equal(await assertLedgerBalance(tx, { ...input, paidAmount: 90 }), 90);
  await assert.rejects(assertLedgerBalance(tx, { ...input, paidAmount: 100 }), { code: "FINANCIAL_LEDGER_CONFLICT" });
});

test("legacy cash without ledger evidence requires review", async () => {
  const tx = fakeTx();
  await assert.rejects(assertLedgerBalance(tx, { organizationId: "org-1", claimId: "legacy", paidAmount: 500 }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  assert.equal(tx._events.length, 0);
});


test("subsequent payments preserve original variance and credit only new cash", () => {
  const initial = { status: "OPEN", expectedPayerPayment: 1000, actualPaidAmount: 600, varianceAmount: 400, recoveredAmount: 0 };
  const partial = subsequentRecoveryUpdate(initial, 600, 900);
  assert.equal(partial.recoveredAmount, "300.00");
  assert.equal(partial.status, "OPEN");
  assert.equal(partial.resolvedAt, null);
  const final = subsequentRecoveryUpdate({ ...initial, ...partial }, 900, 1100);
  assert.equal(final.actualPaidAmount, "1100.00");
  assert.equal(final.recoveredAmount, "400.00");
  assert.equal(final.status, "RECOVERED");
  assert.ok(final.resolvedAt instanceof Date);
});

test("subsequent recovery rejects unreconciled legacy amounts and terminal cases", () => {
  const initial = { status: "OPEN", expectedPayerPayment: 1000, actualPaidAmount: 600, varianceAmount: 400, recoveredAmount: 0 };
  for (const item of [{ ...initial, recoveredAmount: 50 }, { ...initial, actualPaidAmount: 500 }, { ...initial, status: "CLOSED" }, null]) {
    assert.throws(() => subsequentRecoveryUpdate(item, 600, 900), { code: "FINANCIAL_LEDGER_CONFLICT" });
  }
  assert.throws(() => subsequentRecoveryUpdate(initial, 600, 600), { code: "FINANCIAL_LEDGER_CONFLICT" });
});

test("#044 status 22 is a reversal even with positive magnitude and requires correlation", async () => {
  const tx = fakeTx();
  const post = result => postEraFinancialEvents(tx, { organizationId: "org-1", claimId: "claim-1", result });
  await post({ transactionId: "ORIG-22", paidAmount: 1000 });
  await post({ transactionId: "ADD-22", paidAmount: 200 });
  await assert.rejects(post({ transactionId: "UNLINKED-22", claimStatusCode: "22", paidAmount: 1000 }), { code: "FINANCIAL_LEDGER_CONFLICT" });
  const reversal = await post({ transactionId: "REV-22", claimStatusCode: "22", paidAmount: 1000, replacesTransactionId: "ORIG-22" });
  assert.equal(reversal.cumulativeClaimPaidAmount, 200);
  const corrected = await post({ transactionId: "REP-22", paidAmount: 900, replacesTransactionId: "ORIG-22" });
  assert.equal(corrected.cumulativeClaimPaidAmount, 1100);
  const replay = await post({ transactionId: "REP-22", paidAmount: 900, replacesTransactionId: "ORIG-22" });
  assert.equal(replay.claimEventCreated, false);
  assert.equal(replay.cumulativeClaimPaidAmount, 1100);
  assert.equal(tx._events.length, 4);
});

test("#044 conflicting correction classification and altered replay evidence are rejected", async () => {
  const tx = fakeTx();
  const post = result => postEraFinancialEvents(tx, { organizationId: "org-1", claimId: "claim-1", result });
  await post({ transactionId: "BASE", paidAmount: 100, paymentReference: "EFT-A" });
  for (const result of [
    { transactionId: "BASE", paidAmount: 100, paymentReference: "EFT-B" },
    { transactionId: "BAD", paidAmount: 100, claimStatusCode: "22", financialEventType: "PAYMENT" },
    { transactionId: "BAD", paidAmount: 100, financialEventType: "PAYMENT", replacesTransactionId: "BASE" },
    { transactionId: "BAD", paidAmount: 100, financialEventType: "UNKNOWN" }
  ]) await assert.rejects(post(result), { code: "FINANCIAL_LEDGER_CONFLICT" });
  assert.equal(tx._events.length, 1);
});
