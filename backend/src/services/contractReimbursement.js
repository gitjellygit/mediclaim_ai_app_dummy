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

function percentageTermApproved(contract) {
  return (
    contract?.pricingReviewStatus === "APPROVED" &&
    Boolean(contract?.pricingSourceDocumentId) &&
    (contract.sourceDocuments || []).some(doc => doc.id === contract.pricingSourceDocumentId) &&
    Boolean(contract?.pricingSourcePage || contract?.pricingSourceClause) &&
    Boolean(contract?.pricingReviewedByUserId) &&
    Boolean(contract?.pricingReviewedAt)
  );
}

function percentageValue(contract) {
  const value = Number(contract?.referencePercent);
  return Number.isFinite(value) && value > 0 && value <= 1000 && /^\d+(?:\.\d{1,4})?$/.test(String(value)) ? value : null;
}

function percentOfCents(baseCents, percent) {
  const raw = String(percent);
  if (!/^\d+(?:\.\d{1,4})?$/.test(raw)) throw new Error("Invalid percentage precision");
  const [whole, fraction = ""] = raw.split(".");
  const scaled = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"));
  return (baseCents * scaled + 500000n) / 1000000n;
}

function serviceLineUnits(serviceLine) {
  const raw = serviceLine?.units;
  if (raw == null || raw === "") return 1;
  const units = Number(raw);
  return Number.isFinite(units) && units > 0 ? units : null;
}

function percentagePricingProvenance(contract, extra = {}) {
  return {
    reviewStatus: contract.pricingReviewStatus,
    reviewedByUserId: contract.pricingReviewedByUserId,
    reviewedAt: contract.pricingReviewedAt,
    extractionMethod: contract.pricingExtractionMethod,
    sourceDocumentId: contract.pricingSourceDocumentId,
    sourcePage: contract.pricingSourcePage || null,
    sourceClause: contract.pricingSourceClause || null,
    referencePercent: Number(contract.referencePercent),
    roundingMode: contract.roundingMode || "HALF_UP",
    ...extra
  };
}

function calculatePercentChargeAllowance(serviceLines, contract) {
  if (!percentageTermApproved(contract)) {
    return { available: false, reason: "CONTRACT_PRICING_REVIEW_REQUIRED" };
  }
  const percent = percentageValue(contract);
  if (percent == null) {
    return { available: false, reason: "REFERENCE_PERCENT_MISSING" };
  }

  let expectedCents = 0n;
  const calculatedLines = [];
  const unmatchedLines = [];

  for (const line of serviceLines) {
    const charge = validMoney(line.charge);
    if (charge == null) {
      unmatchedLines.push({
        serviceLineId: line.id,
        cptHcpcsCode: line.cptHcpcsCode,
        reason: "LINE_CHARGE_MISSING"
      });
      continue;
    }
    const lineCents = percentOfCents(moneyCents(charge), percent);
    expectedCents += lineCents;
    calculatedLines.push({
      serviceLineId: line.id,
      cptHcpcsCode: line.cptHcpcsCode,
      modifiers: line.modifiers || [],
      placeOfService: line.placeOfService || null,
      billedCharge: Number(charge),
      referencePercent: percent,
      expectedAmount: Number(moneyFromCents(lineCents)),
      pricingMethod: "PERCENT_CHARGE",
      termProvenance: percentagePricingProvenance(contract)
    });
  }

  if (unmatchedLines.length) {
    return {
      available: false,
      reason: "PERCENT_CHARGE_INPUTS_INCOMPLETE",
      unmatchedLines,
      calculatedLines
    };
  }

  return {
    available: true,
    source: "CONTRACT_PERCENT_CHARGE",
    contractualAllowedAmount: Number(moneyFromCents(expectedCents)),
    calculatedLines,
    pricingEvidence: percentagePricingProvenance(contract)
  };
}

function calculatePercentMedicareAllowance(claim, serviceLines, contract) {
  if (!percentageTermApproved(contract)) {
    return { available: false, reason: "CONTRACT_PRICING_REVIEW_REQUIRED" };
  }
  const percent = percentageValue(contract);
  if (percent == null) {
    return { available: false, reason: "REFERENCE_PERCENT_MISSING" };
  }

  const schedule = contract.medicareRateSchedule;
  if (!schedule) {
    return { available: false, reason: "MEDICARE_SCHEDULE_MISSING" };
  }

  if (schedule.status !== "ACTIVE" || (contract.organizationId && schedule.organizationId !== contract.organizationId) || !schedule.locality || !schedule.source) return { available: false, reason: "MEDICARE_SCHEDULE_NOT_VERIFIED" };
  const dos = claimDate(claim);
  if (!dos) {
    return { available: false, reason: "CLAIM_SERVICE_DATE_MISSING" };
  }

  const scheduleFrom = new Date(schedule.effectiveFrom);
  const scheduleTo = schedule.effectiveTo ? new Date(schedule.effectiveTo) : null;
  if (
    Number.isNaN(scheduleFrom.getTime()) ||
    dos < scheduleFrom ||
    (scheduleTo && dos > scheduleTo)
  ) {
    return {
      available: false,
      reason: "MEDICARE_SCHEDULE_NOT_EFFECTIVE_FOR_DOS",
      scheduleYear: schedule.year,
      locality: schedule.locality
    };
  }

  if (Number(schedule.year) !== dos.getUTCFullYear()) {
    return {
      available: false,
      reason: "MEDICARE_SCHEDULE_YEAR_MISMATCH",
      scheduleYear: schedule.year,
      serviceYear: dos.getUTCFullYear(),
      locality: schedule.locality
    };
  }

  if ((claim.serviceLines || []).some(line => [line.serviceDateFrom, line.serviceDateTo].filter(Boolean).some(value => { const date = new Date(value); return Number.isNaN(date.getTime()) || date < scheduleFrom || (scheduleTo && date > scheduleTo) || date.getUTCFullYear() !== Number(schedule.year); }))) return { available: false, reason: "MEDICARE_SCHEDULE_NOT_EFFECTIVE_FOR_DOS" };
  const rateLines = Array.isArray(schedule.lines) ? schedule.lines : [];
  let expectedCents = 0n;
  const calculatedLines = [];
  const unmatchedLines = [];

  for (const line of serviceLines) {
    const units = serviceLineUnits(line);
    if (units == null) {
      unmatchedLines.push({
        serviceLineId: line.id,
        cptHcpcsCode: line.cptHcpcsCode,
        reason: "INVALID_RATE_OR_UNITS"
      });
      continue;
    }

    const matches = rateLines
      .map((rate) => ({ rate, score: feeLineScore(rate, line) }))
      .filter((item) => item.score >= 0)
      .sort((a, b) => b.score - a.score);

    const bestScore = matches[0]?.score ?? -1;
    const best = matches.filter((item) => item.score === bestScore);
    if (best.length !== 1) {
      unmatchedLines.push({
        serviceLineId: line.id,
        cptHcpcsCode: line.cptHcpcsCode,
        reason: best.length > 1
          ? "AMBIGUOUS_MEDICARE_RATE"
          : "MEDICARE_RATE_NOT_FOUND"
      });
      continue;
    }

    const amount = validMoney(best[0].rate.amount);
    if (amount == null) {
      unmatchedLines.push({
        serviceLineId: line.id,
        cptHcpcsCode: line.cptHcpcsCode,
        reason: "INVALID_MEDICARE_RATE"
      });
      continue;
    }

    const baseCents = BigInt(Math.round(Number(moneyCents(amount)) * units));
    const lineCents = percentOfCents(baseCents, percent);
    expectedCents += lineCents;
    calculatedLines.push({
      serviceLineId: line.id,
      cptHcpcsCode: line.cptHcpcsCode,
      modifiers: line.modifiers || [],
      placeOfService: line.placeOfService || null,
      units,
      medicareRateLineId: best[0].rate.id,
      medicareAmountPerUnit: Number(amount),
      medicareScheduleYear: schedule.year,
      medicareLocality: schedule.locality,
      referencePercent: percent,
      expectedAmount: Number(moneyFromCents(lineCents)),
      pricingMethod: "PERCENT_MEDICARE",
      termProvenance: percentagePricingProvenance(contract, {
        medicareScheduleId: schedule.id,
        medicareScheduleYear: schedule.year,
        medicareLocality: schedule.locality,
        medicareSource: schedule.source
      })
    });
  }

  if (unmatchedLines.length) {
    return {
      available: false,
      reason: "MEDICARE_PRICING_INPUTS_INCOMPLETE",
      scheduleYear: schedule.year,
      locality: schedule.locality,
      unmatchedLines,
      calculatedLines
    };
  }

  return {
    available: true,
    source: "CONTRACT_PERCENT_MEDICARE",
    contractualAllowedAmount: Number(moneyFromCents(expectedCents)),
    calculatedLines,
    pricingEvidence: percentagePricingProvenance(contract, {
      medicareScheduleId: schedule.id,
      medicareScheduleYear: schedule.year,
      medicareLocality: schedule.locality,
      medicareSource: schedule.source
    })
  };
}

function provisionEvidence(provision) {
  return {
    provisionId: provision.id,
    provisionType: provision.provisionType,
    reviewStatus: provision.reviewStatus,
    reviewedByUserId: provision.reviewedByUserId,
    reviewedAt: provision.reviewedAt,
    extractionMethod: provision.extractionMethod,
    sourceDocumentId: provision.sourceDocumentId || provision.sourceDocument?.id || null,
    sourceDocumentName: provision.sourceDocument?.fileName || null,
    sourceDocumentType: provision.sourceDocument?.documentType || null,
    sourcePage: provision.sourcePage || null,
    sourceClause: provision.sourceClause || null
  };
}

function provisionExecutable(provision) {
  return (
    provision?.reviewStatus === "APPROVED" &&
    Boolean(provision?.sourceDocumentId || provision?.sourceDocument?.id) &&
    Boolean(provision?.sourcePage || provision?.sourceClause) &&
    Boolean(provision?.reviewedByUserId) &&
    Boolean(provision?.reviewedAt)
  );
}

function validProvisionPercent(value, { max = 1000 } = {}) {
  const percent = Number(value);
  return Number.isFinite(percent) && percent > 0 && percent <= max && /^\d+(?:\.\d{1,4})?$/.test(String(percent))
    ? percent
    : null;
}

function lineById(serviceLines) {
  return new Map((serviceLines || []).map((line) => [line.id, line]));
}

function applyContractProvisions(serviceLines, calculatedLines, contract) {
  const provisions = (contract?.provisions || [])
    .filter((item) => String(item?.status || "ACTIVE").toUpperCase() === "ACTIVE")
    .sort((a, b) => Number(a.priority || 100) - Number(b.priority || 100));

  if (!provisions.length) {
    return {
      available: true,
      calculatedLines,
      expectedCents: calculatedLines.reduce(
        (sum, line) => sum + moneyCents(line.expectedAmount || 0),
        0n
      ),
      appliedProvisions: []
    };
  }

  if (new Set(provisions.map(p => p.priority ?? 100)).size !== provisions.length) return { available: false, reason: "AMBIGUOUS_CONTRACT_PROVISION_ORDER" };
  for (const provision of provisions) {
    if (!provisionExecutable(provision)) {
      return {
        available: false,
        reason: "CONTRACT_PROVISION_REVIEW_REQUIRED",
        provision: provisionEvidence(provision)
      };
    }
    if (provision.provisionType === "UNSUPPORTED_CLAUSE") {
      return {
        available: false,
        reason: "UNSUPPORTED_CONTRACT_PROVISION",
        provision: provisionEvidence(provision)
      };
    }
  }

  const serviceMap = lineById(serviceLines);
  let lines = calculatedLines.map((line) => ({
    ...line,
    baseExpectedAmount:
      line.baseExpectedAmount == null
        ? Number(line.expectedAmount || 0)
        : Number(line.baseExpectedAmount),
    appliedProvisions: Array.isArray(line.appliedProvisions)
      ? [...line.appliedProvisions]
      : []
  }));
  const appliedProvisions = [];

  for (const provision of provisions) {
    const params = provision.parameters && typeof provision.parameters === "object"
      ? provision.parameters
      : {};
    const evidence = provisionEvidence(provision);

    if (provision.provisionType === "MODIFIER_PERCENT") {
      const modifier = normalize(params.modifier);
      const percent = validProvisionPercent(params.percent);
      if (!modifier || percent == null) {
        return { available: false, reason: "INVALID_CONTRACT_PROVISION_PARAMETERS", provision: evidence };
      }

      lines = lines.map((line) => {
        const sourceLine = serviceMap.get(line.serviceLineId);
        const modifiers = Array.isArray(sourceLine?.modifiers)
          ? sourceLine.modifiers.map(normalize)
          : [];
        if (!modifiers.includes(modifier)) return line;
        const adjustedCents = percentOfCents(moneyCents(line.expectedAmount || 0), percent);
        return {
          ...line,
          expectedAmount: Number(moneyFromCents(adjustedCents)),
          appliedProvisions: [
            ...line.appliedProvisions,
            { ...evidence, parameters: { modifier, percent } }
          ]
        };
      });
      appliedProvisions.push({ ...evidence, parameters: { modifier, percent } });
      continue;
    }

    if (provision.provisionType === "MULTIPLE_PROCEDURE_REDUCTION") {
      const codes = Array.isArray(params.codes)
        ? params.codes.map(normalize).filter(Boolean)
        : [];
      const secondaryPercent = validProvisionPercent(params.secondaryPercent, { max: 100 });
      if (!codes.length || secondaryPercent == null) {
        return { available: false, reason: "INVALID_CONTRACT_PROVISION_PARAMETERS", provision: evidence };
      }

      const candidates = lines
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => codes.includes(normalize(line.cptHcpcsCode)))
        .sort((a, b) => Number(b.line.expectedAmount || 0) - Number(a.line.expectedAmount || 0));

      for (let index = 1; index < candidates.length; index += 1) {
        const candidate = candidates[index];
        const current = lines[candidate.index];
        const adjustedCents = percentOfCents(
          moneyCents(current.expectedAmount || 0),
          secondaryPercent
        );
        lines[candidate.index] = {
          ...current,
          expectedAmount: Number(moneyFromCents(adjustedCents)),
          appliedProvisions: [
            ...current.appliedProvisions,
            { ...evidence, parameters: { codes, secondaryPercent } }
          ]
        };
      }
      appliedProvisions.push({ ...evidence, parameters: { codes, secondaryPercent } });
      continue;
    }

    if (provision.provisionType === "BUNDLE_EXCLUSION") {
      const primaryCode = normalize(params.primaryCode);
      const bundledCodes = Array.isArray(params.bundledCodes)
        ? params.bundledCodes.map(normalize).filter(Boolean)
        : [];
      if (!primaryCode || !bundledCodes.length) {
        return { available: false, reason: "INVALID_CONTRACT_PROVISION_PARAMETERS", provision: evidence };
      }

      const primaryPresent = lines.some(
        (line) => normalize(line.cptHcpcsCode) === primaryCode
      );
      if (primaryPresent) {
        lines = lines.map((line) => {
          if (!bundledCodes.includes(normalize(line.cptHcpcsCode))) return line;
          return {
            ...line,
            expectedAmount: 0,
            appliedProvisions: [
              ...line.appliedProvisions,
              { ...evidence, parameters: { primaryCode, bundledCodes } }
            ]
          };
        });
      }
      appliedProvisions.push({ ...evidence, parameters: { primaryCode, bundledCodes } });
      continue;
    }

    if (provision.provisionType === "LESSER_OF_CHARGE") {
      const codes = Array.isArray(params.codes)
        ? params.codes.map(normalize).filter(Boolean)
        : [];
      if (!codes.length) {
        return { available: false, reason: "INVALID_CONTRACT_PROVISION_PARAMETERS", provision: evidence };
      }

      for (let index = 0; index < lines.length; index += 1) {
        const current = lines[index];
        if (!codes.includes(normalize(current.cptHcpcsCode))) continue;
        const sourceLine = serviceMap.get(current.serviceLineId);
        const charge = validMoney(sourceLine?.charge);
        if (charge == null) {
          return {
            available: false,
            reason: "LESSER_OF_CHARGE_INPUT_MISSING",
            provision: evidence,
            serviceLineId: current.serviceLineId
          };
        }
        const currentCents = moneyCents(current.expectedAmount || 0);
        const chargeCents = moneyCents(charge);
        const adjustedCents = currentCents < chargeCents ? currentCents : chargeCents;
        lines[index] = {
          ...current,
          billedCharge: Number(charge),
          expectedAmount: Number(moneyFromCents(adjustedCents)),
          appliedProvisions: [
            ...current.appliedProvisions,
            { ...evidence, parameters: { codes } }
          ]
        };
      }
      appliedProvisions.push({ ...evidence, parameters: { codes } });
      continue;
    }

    return {
      available: false,
      reason: "UNSUPPORTED_CONTRACT_PROVISION",
      provision: evidence
    };
  }

  return {
    available: true,
    calculatedLines: lines,
    expectedCents: lines.reduce(
      (sum, line) => sum + moneyCents(line.expectedAmount || 0),
      0n
    ),
    appliedProvisions
  };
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
  const pricingMethod = String(contract.pricingMethod || "FEE_SCHEDULE").toUpperCase();
  if (!["FEE_SCHEDULE", "PERCENT_MEDICARE", "PERCENT_CHARGE"].includes(pricingMethod)) {
    return { available: false, reason: "PRICING_METHOD_REQUIRES_MANUAL_REVIEW", pricingMethod, reviewPath: "CONTRACT_REVIEW", contractId: contract.id, message: "Pricing method recognized but not automatically adjudicated." };
  }
  if (String(claim.claimForm || "").toUpperCase() === "INSTITUTIONAL") {
    return {
      available: false,
      reason: "INSTITUTIONAL_CONTRACT_CALCULATION_NOT_SUPPORTED", pricingMethod, reviewPath: "CONTRACT_REVIEW"
    };
  }

  const serviceLines = (claim.serviceLines || []).filter(
    (line) => line?.verified !== false && String(line?.cptHcpcsCode || "").trim()
  );
  if (!serviceLines.length) {
    return { available: false, reason: "NO_VERIFIED_SERVICE_LINES" };
  }

  if (serviceLines.length !== (claim.serviceLines || []).length) return { available: false, reason: "UNVERIFIED_SERVICE_LINES", reviewPath: "CONTRACT_REVIEW" };
  let allowanceCalculation = null;
  if (pricingMethod === "PERCENT_CHARGE") allowanceCalculation = calculatePercentChargeAllowance(serviceLines, contract);
  if (pricingMethod === "PERCENT_MEDICARE") allowanceCalculation = calculatePercentMedicareAllowance(claim, serviceLines, contract);
  if (allowanceCalculation && !allowanceCalculation.available) return { ...allowanceCalculation, contractId: contract.id, reviewPath: "CONTRACT_REVIEW" };
  const feeLines = Array.isArray(contract.feeScheduleLines)
    ? contract.feeScheduleLines
    : [];
  let calculatedLines = allowanceCalculation?.calculatedLines || [];
  const unmatchedLines = [];
  let expectedCents = allowanceCalculation ? moneyCents(allowanceCalculation.contractualAllowedAmount) : 0n;

  if (pricingMethod === "FEE_SCHEDULE") for (const serviceLine of serviceLines) {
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

  const provisionResult = applyContractProvisions(serviceLines, calculatedLines, contract);
  if (!provisionResult.available) return { ...provisionResult, contractId: contract.id, reviewPath: "CONTRACT_REVIEW" };
  calculatedLines = provisionResult.calculatedLines;
  expectedCents = provisionResult.expectedCents;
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
          source: allowanceCalculation?.source || "CONTRACT_FEE_SCHEDULE",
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
    source: allowanceCalculation?.source || "CONTRACT_FEE_SCHEDULE",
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
        source: allowanceCalculation?.source || "CONTRACT_FEE_SCHEDULE",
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
    calculatedLines,
    appliedProvisions: provisionResult.appliedProvisions,
    pricingEvidence: allowanceCalculation?.pricingEvidence || null
  };
}
