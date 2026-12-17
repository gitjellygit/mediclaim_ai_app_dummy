# Behavioral health acceptance checkpoint
PRs #255–259 merged. BH07 adds synthetic local fixtures and browser/API integration smoke coverage. This is not full clinical acceptance.

Local only: run backend migrations, then BH07_SYNTHETIC_SEED=true npm run seed:bh07. The fixture script is additive and uses deterministic identities; reruns preserve existing fixtures. No real patient data. Never run on production.

Open acceptance gaps:
- BH01 encounter inventory including unclaimed visits; actual signature verification.
- BH02 treatment plan, medical necessity, duration and encounter-specific reviewed evidence.
- BH03 controlled clinical approval, idempotent billing handoff and readiness invalidation.
- BH04 shared authorization identity across claims, EHR consumption and reversal/correction.
- BH05 verified provider encounter attribution and turnaround.
- BH06 historical staff productivity, behavioral cohort selection and reconciled line-level revenue.
- BH07 complete lifecycle acceptance and local UAT. Current smoke test verifies advisory blockers and endpoint/UI availability, not all state changes.
Original remediation paused 17/100; #044 remains partial. No deployment.
