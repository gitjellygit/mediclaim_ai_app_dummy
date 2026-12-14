import { moneyCents, moneyFromCents, validMoney } from "../utils/money.js";

function normalize(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function claimDate(claim) {
  const raw =
    claim?.dateOfService ||
    claim?.serviceLines?.find((line) => line?.serviceDateFrom)?.serviceDateFrom ||
    null;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function inEffectiveWindow(contract, date) {
  if (!date) return false;
  const from = new Date(contract.effectiveFrom);
  const to = contract.effectiveTo ? new Date(contract.effectiveTo) : null;
  if (Number.isNaN(from.getTime())) return false;
  return date >= from && (!to || date <= to);
}

function payerMatchScore(contract, claim) {
  const claimEdi = normalize(claim?.payerEdiId);
  const contractEdi = normalize(contract?.payerEdiId);
  if (claimEdi && contractEdi) {
    if (claimEdi === contractEdi) return 3;
    // When both sides carry an explicit payer identifier, a mismatch is
    // authoritative. Never fall back to a name match and risk applying the
    // wrong contract.
    return 0;
  }

  const claimName = normalizeName(claim?.payerName);
  const connectedName = normalizeName(claim?.connectedPayerName);
  const contractName = normalizeName(contract?.payerName);
  if (contractName && (contractName === claimName || contractName === connectedName)) return 2;
  return 0;
}

function contractScopeResult(contract, claim) {
  const missing = [], mismatched = [];
  let specificity = 0;
  for (const field of ["productType", "groupNumber", "networkStatus", "providerTin"]) {
    if (!normalize(contract[field])) continue;
    specificity++;
    if (!normalize(claim?.[field]) || (field === "networkStatus" && ["UNKNOWN", "PENDING", "NOT_VERIFIED"].includes(normalize(claim[field])))) missing.push(field);
    else if (normalize(contract[field]) !== normalize(claim[field])) mismatched.push(field);
  }
  if (normalize(contract.placeOfService)) {
    specificity++;
    const lines = claim?.serviceLines || [];
    if (!lines.length || lines.some(line => line.verified === false || !normalize(line.placeOfService))) missing.push("placeOfService");
    if (lines.some(line => line.verified !== false && normalize(line.placeOfService) && normalize(line.placeOfService) !== normalize(contract.placeOfService))) mismatched.push("placeOfService");
  }
  return { specificity, missing, mismatched, matches: !missing.length && !mismatched.length };
}

function candidateSummary({ contract, payerScore, scope }) {
  return { contractId: contract.id, contractName: contract.name, contractVersion: contract.version,
    payerMatchScore: payerScore, applicabilitySpecificity: scope.specificity,
    missingApplicability: scope.missing, mismatchedApplicability: scope.mismatched };
}

export function resolveApplicableContract(claim, contracts = []) {
  const dos = claimDate(claim);
  const dates = [dos, ...(claim?.serviceLines || []).flatMap(line => [line.serviceDateFrom, line.serviceDateTo]).filter(Boolean).map(value => new Date(value))];
  if (!dos || dates.some(date => !date || Number.isNaN(date.getTime()))) return { status: "UNAVAILABLE", reason: "CLAIM_SERVICE_DATE_MISSING", contract: null, candidates: [] };
  const candidates = contracts.filter(contract => String(contract.status || "").toUpperCase() === "ACTIVE")
    .filter(contract => dates.every(date => inEffectiveWindow(contract, date)))
    .map(contract => ({ contract, payerScore: payerMatchScore(contract, claim), scope: contractScopeResult(contract, claim) }))
    .filter(item => item.payerScore > 0 && !item.scope.mismatched.length);
  const applicable = candidates.filter(item => item.scope.matches);
  const ranked = applicable.sort((a,b) => b.payerScore - a.payerScore || b.scope.specificity - a.scope.specificity);
  const best = ranked[0];
  // A potentially applicable scoped contract must not be silently bypassed by a generic fallback.
  const unresolved = candidates.filter(item => item.scope.missing.length && (!best || item.payerScore > best.payerScore || (item.payerScore === best.payerScore && item.scope.specificity >= best.scope.specificity)));
  if (unresolved.length || !best) return { status: "UNAVAILABLE", reason: candidates.length ? "CONTRACT_APPLICABILITY_NOT_VERIFIABLE" : "NO_APPLICABLE_CONTRACT", contract: null, candidates: candidates.map(candidateSummary) };
  const tied = ranked.filter(item => item.payerScore === best.payerScore && item.scope.specificity === best.scope.specificity);
  if (tied.length > 1) return { status: "AMBIGUOUS", reason: "AMBIGUOUS_CONTRACT_MATCH", contract: null, candidates: tied.map(candidateSummary) };
  return { status: "MATCHED", reason: null, contract: best.contract, candidates: [candidateSummary(best)] };
}

export function selectApplicableContract(claim, contracts = []) {
  return resolveApplicableContract(claim, contracts).contract;
}

function feeLineScore(fee, serviceLine) {
  if (normalize(fee.cptHcpcsCode) !== normalize(serviceLine.cptHcpcsCode)) return -1;

  let score = 0;
  if (fee.modifier) {
    const modifiers = Array.isArray(serviceLine.modifiers)
      ? serviceLine.modifiers.map(normalize)
      : [];
    if (!modifiers.includes(normalize(fee.modifier))) return -1;
    score += 2;
  }
  if (fee.placeOfService) {
    if (normalize(fee.placeOfService) !== normalize(serviceLine.placeOfService)) return -1;
    score += 1;
  }
  return score;
}

function verifiedPatientResponsibility(claim, explicitEvidence = null) {
  if (explicitEvidence?.amount != null) {
    const explicitAmount = validMoney(explicitEvidence.amount);
    if (explicitAmount != null) {
      return {
        amount: Number(explicitAmount),
        source: explicitEvidence.source || "PAYER_REMITTANCE",
        label: explicitEvidence.label || "Payer-reported patient responsibility",
        sourceDetail: explicitEvidence.sourceDetail || null
      };
    }
  }

  const amount = validMoney(claim?.patientResponsibility);
  if (amount == null) return null;

  const provenance = claim?.fieldProvenance?.patientResponsibility || null;
  if (!provenance || provenance.verified !== true) return null;

  return {
    amount: Number(amount),
    source: provenance.source || "VERIFIED_CLAIM_FIELD",
    label: provenance.label || "Verified patient responsibility",
    sourceDetail: provenance.sourceDetail || null
  };
}

export function calculateContractExpectedPayment(
  claim,
  contract,
  { patientResponsibilityEvidence = null } = {}
) {
  if (!claim || !contract) {
    return { available: false, reason: "CONTRACT_NOT_AVAILABLE" };
  }
  if (String(claim.claimForm || "").toUpperCase() === "INSTITUTIONAL") {
    return {
      available: false,
      reason: "INSTITUTIONAL_CONTRACT_CALCULATION_NOT_SUPPORTED"
    };
  }

  const serviceLines = (claim.serviceLines || []).filter(
    (line) => line?.verified !== false && String(line?.cptHcpcsCode || "").trim()
  );
  if (!serviceLines.length) {
    return { available: false, reason: "NO_VERIFIED_SERVICE_LINES" };
  }

  const feeLines = Array.isArray(contract.feeScheduleLines)
    ? contract.feeScheduleLines
    : [];
  const calculatedLines = [];
  const unmatchedLines = [];
  let expectedCents = 0n;

  for (const serviceLine of serviceLines) {
    const matches = feeLines
      .map((fee) => ({ fee, score: feeLineScore(fee, serviceLine) }))
      .filter((item) => item.score >= 0)
      .sort((a, b) => b.score - a.score);

    const bestMatches = matches.filter(item => item.score === matches[0]?.score);
    if (bestMatches.length > 1) {
      unmatchedLines.push({ serviceLineId: serviceLine.id, cptHcpcsCode: serviceLine.cptHcpcsCode, reason: "AMBIGUOUS_FEE_SCHEDULE_MATCH", candidateFeeScheduleLineIds: bestMatches.map(item => item.fee.id) });
      continue;
    }
    const executableMatches = bestMatches.filter(({ fee }) =>
      fee.reviewStatus === "APPROVED" &&
      Boolean(fee.sourceDocumentId || fee.sourceDocument?.id) &&
      Boolean(fee.sourcePage || fee.sourceClause) &&
      Boolean(fee.reviewedAt) &&
      Boolean(fee.reviewedByUserId)
    );

    if (matches.length && !executableMatches.length) {
      unmatchedLines.push({
        serviceLineId: serviceLine.id,
        cptHcpcsCode: serviceLine.cptHcpcsCode,
        modifiers: serviceLine.modifiers || [],
        placeOfService: serviceLine.placeOfService || null,
        reason: "CONTRACT_TERM_NOT_APPROVED",
        candidateFeeScheduleLineIds: matches.map((item) => item.fee.id)
      });
      continue;
    }

    const matched = executableMatches[0]?.fee || null;
    if (!matched) {
      unmatchedLines.push({
        serviceLineId: serviceLine.id,
        cptHcpcsCode: serviceLine.cptHcpcsCode,
        modifiers: serviceLine.modifiers || [],
        placeOfService: serviceLine.placeOfService || null
      });
      continue;
    }

    const rate = validMoney(matched.unitRate);
    const rawUnits = serviceLine.units;
    const units =
      rawUnits == null || rawUnits === ""
        ? 1
        : Number(rawUnits);
    if (rate == null || !Number.isFinite(units) || units <= 0) {
      unmatchedLines.push({
        serviceLineId: serviceLine.id,
        cptHcpcsCode: serviceLine.cptHcpcsCode,
        reason: "INVALID_RATE_OR_UNITS"
      });
      continue;
    }

    const rateCents = moneyCents(rate);
    const lineCents = BigInt(Math.round(Number(rateCents) * units));
    expectedCents += lineCents;
    calculatedLines.push({
      serviceLineId: serviceLine.id,
      cptHcpcsCode: serviceLine.cptHcpcsCode,
      modifiers: serviceLine.modifiers || [],
      placeOfService: serviceLine.placeOfService || null,
      units,
      feeScheduleLineId: matched.id,
      unitRate: Number(rate),
      expectedAmount: Number(moneyFromCents(lineCents)),
      termProvenance: {
        reviewStatus: matched.reviewStatus,
        reviewedByUserId: matched.reviewedByUserId,
        reviewedAt: matched.reviewedAt,
        extractionMethod: matched.extractionMethod,
        sourceDocumentId: matched.sourceDocumentId || matched.sourceDocument?.id || null,
        sourceDocumentName: matched.sourceDocument?.fileName || null,
        sourceDocumentType: matched.sourceDocument?.documentType || null,
        sourcePage: matched.sourcePage || null,
        sourceClause: matched.sourceClause || null
      }
    });
  }

  if (unmatchedLines.length) {
    const hasUnapprovedTerm = unmatchedLines.some(
      (line) => line.reason === "CONTRACT_TERM_NOT_APPROVED"
    );
    return {
      available: false,
      reason: unmatchedLines.some(line => line.reason === "AMBIGUOUS_FEE_SCHEDULE_MATCH")
        ? "AMBIGUOUS_FEE_SCHEDULE_MATCH"
        : hasUnapprovedTerm
        ? "CONTRACT_TERM_REVIEW_REQUIRED"
        : "INCOMPLETE_FEE_SCHEDULE",
      contractId: contract.id,
      contractName: contract.name,
      contractVersion: contract.version,
      unmatchedLines,
      calculatedLines
    };
  }

  const contractualAllowedAmount = Number(moneyFromCents(expectedCents));
  const patientShare = verifiedPatientResponsibility(
    claim,
    patientResponsibilityEvidence
  );

  if (!patientShare) {
    return {
      available: false,
      reason: "PATIENT_RESPONSIBILITY_NOT_VERIFIED",
      contractId: contract.id,
      contractName: contract.name,
      contractVersion: contract.version,
      effectiveFrom: contract.effectiveFrom,
      effectiveTo: contract.effectiveTo || null,
      contractualAllowedAmount,
      calculatedLines,
      components: {
        contractualAllowedAmount: {
          amount: contractualAllowedAmount,
          source: "CONTRACT_FEE_SCHEDULE",
          contractId: contract.id,
          contractVersion: contract.version
        },
        patientResponsibility: {
          amount: claim?.patientResponsibility == null
            ? null
            : Number(claim.patientResponsibility),
          source: "UNVERIFIED"
        },
        expectedPayerPayment: {
          amount: null,
          source: "CANNOT_VERIFY"
        }
      }
    };
  }

  const expectedPayerCents = expectedCents - moneyCents(patientShare.amount);
  if (expectedPayerCents < 0n) {
    return {
      available: false,
      reason: "PATIENT_RESPONSIBILITY_EXCEEDS_CONTRACT_ALLOWANCE",
      contractId: contract.id,
      contractName: contract.name,
      contractVersion: contract.version,
      contractualAllowedAmount,
      patientResponsibility: patientShare.amount,
      calculatedLines
    };
  }

  const expectedPayerPayment = Number(moneyFromCents(expectedPayerCents));
  return {
    available: true,
    source: "CONTRACT_FEE_SCHEDULE",
    contractId: contract.id,
    contractName: contract.name,
    contractVersion: contract.version,
    effectiveFrom: contract.effectiveFrom,
    effectiveTo: contract.effectiveTo || null,
    contractualAllowedAmount,
    patientResponsibility: patientShare.amount,
    expectedPayerPayment,
    components: {
      contractualAllowedAmount: {
        amount: contractualAllowedAmount,
        source: "CONTRACT_FEE_SCHEDULE",
        contractId: contract.id,
        contractVersion: contract.version
      },
      patientResponsibility: patientShare,
      expectedPayerPayment: {
        amount: expectedPayerPayment,
        source: "DERIVED",
        formula: "contractualAllowedAmount - verifiedPatientResponsibility"
      }
    },
    calculatedLines
  };
}
