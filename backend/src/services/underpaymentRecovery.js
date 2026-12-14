import { differenceMoney, validMoney } from "../utils/money.js";
import { calculateContractExpectedPayment, resolveApplicableContract } from "./contractReimbursement.js";

const TRANSITIONS = {
  OPEN: new Set(["OPEN", "REVIEWING", "WRITTEN_OFF", "CLOSED"]),
  REVIEWING: new Set(["REVIEWING", "DISPUTE_PREPARED", "WRITTEN_OFF", "CLOSED"]),
  DISPUTE_PREPARED: new Set(["DISPUTE_PREPARED", "REVIEWING", "DISPUTE_SUBMITTED", "WRITTEN_OFF", "CLOSED"]),
  DISPUTE_SUBMITTED: new Set(["DISPUTE_SUBMITTED", "RECOVERED", "WRITTEN_OFF", "CLOSED"]),
  RECOVERED: new Set(["RECOVERED", "CLOSED"]),
  WRITTEN_OFF: new Set(["WRITTEN_OFF", "CLOSED"]),
  CLOSED: new Set(["CLOSED"])
};

export function canTransitionUnderpayment(from, to) {
  return Boolean(TRANSITIONS[from]?.has(to));
}

export function assertUnderpaymentTransition(from, to) {
  if (!canTransitionUnderpayment(from, to)) {
    const error = new Error(`Invalid underpayment case status transition: ${from} -> ${to}`);
    error.status = 409;
    error.code = "INVALID_UNDERPAYMENT_TRANSITION";
    throw error;
  }
  return to;
}

export function calculatePaymentVariance(expectedPayerPayment, actualPaidAmount) {
  const expected = validMoney(expectedPayerPayment);
  const actual = validMoney(actualPaidAmount);
  if (expected == null || actual == null) return null;

  const varianceAmount = Math.max(0, differenceMoney(expected, actual));
  return {
    expectedPayerPayment: Number(expected),
    actualPaidAmount: Number(actual),
    varianceAmount
  };
}

export function expectedPaymentFromClaim(claim, contractCalculation = null) {
  if (contractCalculation?.available === true && claim?.paidAmount != null) {
    const variance = calculatePaymentVariance(
      contractCalculation.expectedPayerPayment,
      claim.paidAmount
    );
    if (!variance) return null;

    return {
      ...variance,
      sourceTransactionId: null,
      expectedPaymentSource: "CONTRACT_FEE_SCHEDULE",
      expectedPaymentBasis: "CONTRACT_VERIFIED",
      contractComplianceVerified: variance.varianceAmount === 0,
      contractId: contractCalculation.contractId,
      calculationSnapshot: contractCalculation,
      hasUnderpayment: variance.varianceAmount > 0
    };
  }

  const remittance = (claim?.payerTransactions || []).find(
    (tx) => tx.transactionType === "REMITTANCE"
  );
  const response = remittance?.responsePayload || {};
  const expected =
    response.expectedPayerPayment ??
    response.approvedAmount ??
    (claim?.fieldProvenance?.approvedAmount?.verified === true ? claim.approvedAmount : null) ??
    null;

  if (expected == null || claim?.paidAmount == null) return null;

  const variance = calculatePaymentVariance(expected, claim.paidAmount);
  if (!variance) return null;

  return {
    ...variance,
    sourceTransactionId: remittance?.transactionId || null,
    expectedPaymentSource: "REMITTANCE_EXPECTATION",
    expectedPaymentBasis: "PAYER_STATED",
    contractComplianceVerified: false,
    contractId: null,
    calculationSnapshot: contractCalculation?.available === false
      ? {
          contractCalculationAvailable: false,
          reason: contractCalculation.reason,
          contractId: contractCalculation.contractId || null,
          contractName: contractCalculation.contractName || null,
          contractVersion: contractCalculation.contractVersion || null,
          contractualAllowedAmount: contractCalculation.contractualAllowedAmount ?? null,
          unmatchedLines: contractCalculation.unmatchedLines || [],
          candidateContracts: contractCalculation.candidateContracts || [],
          reviewPath: contractCalculation.reviewPath || null,
          pricingMethod: contractCalculation.pricingMethod || null
        }
      : {
          contractCalculationAvailable: false,
          reason: "NO_APPLICABLE_CONTRACT",
          sourceTransactionId: remittance?.transactionId || null
        },
    hasUnderpayment: variance.varianceAmount > 0
  };
}

export const underpaymentTransitionMatrix = TRANSITIONS;


export async function resolveUnderpaymentExpectation(
  db,
  claim,
  {
    payerExpectedPayment = null,
    actualPaidAmount = null,
    sourceTransactionId = null,
    patientResponsibilityEvidence = null
  } = {}
) {
  const contracts = await db.payerContract.findMany({
    where: {
      organizationId: claim.organizationId,
      status: "ACTIVE"
    },
    include: { feeScheduleLines: { include: { sourceDocument: true } }, provisions: { include: { sourceDocument: true }, orderBy: { priority: "asc" } }, medicareRateSchedule: { include: { lines: true } }, sourceDocuments: true },
    orderBy: { effectiveFrom: "desc" }
  });

  const contractResolution = resolveApplicableContract(claim, contracts);
  const contractCalculation = contractResolution.status === "MATCHED"
    ? calculateContractExpectedPayment(claim, contractResolution.contract, {
        patientResponsibilityEvidence
      })
    : {
        available: false,
        reason: contractResolution.reason,
        candidateContracts: contractResolution.candidates || []
      };

  const paymentClaim = {
    ...claim,
    paidAmount:
      actualPaidAmount == null ? claim.paidAmount : actualPaidAmount
  };

  if (contractCalculation.available) {
    return expectedPaymentFromClaim(paymentClaim, contractCalculation);
  }

  const remittanceClaim = {
    ...paymentClaim,
    approvedAmount:
      payerExpectedPayment == null
        ? paymentClaim.approvedAmount
        : payerExpectedPayment,
    payerTransactions: sourceTransactionId
      ? [
          {
            transactionType: "REMITTANCE",
            transactionId: sourceTransactionId,
            responsePayload: {
              expectedPayerPayment: payerExpectedPayment
            }
          },
          ...(paymentClaim.payerTransactions || [])
        ]
      : paymentClaim.payerTransactions || []
  };

  return expectedPaymentFromClaim(remittanceClaim, contractCalculation);
}
