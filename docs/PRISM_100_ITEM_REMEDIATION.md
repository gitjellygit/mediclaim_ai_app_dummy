# PRISM 100-item remediation program

## Batch 1A — Financial correctness

Scope is intentionally limited to confirmed correctness defects.

| Item | Status | Acceptance |
| --- | --- | --- |
| Zero service-line units | Implemented; automated test added; VPS verification pending | Explicit `units=0` must never default to 1 or produce an expected payment |
| Payer/contract identity mismatch | Implemented; automated test added; VPS verification pending | Conflicting explicit payer EDI IDs must never fall back to payer-name matching |
| Patient responsibility vs payer shortfall | Implemented; automated test added; VPS verification pending | Missing patient responsibility must remain unknown; payer underpayment must not be shifted to the patient |
| Policy applicability date | Implemented; automated test added; VPS verification pending | Local eligibility must evaluate policy coverage on the claim DOS, not the current date |
| Missing payment reference signal | Implemented; automated test added; VPS verification pending | Posted local remittance without a payment reference must expose an explicit missing-reference signal |

### Deferred to Batch 1B

- confidence/readiness label semantics
- blocking vs warning presentation
- broader missing-reference/readiness UI
- manual correction/override messaging

### Merge gate

Batch 1A is complete only after:

1. backend lint/tests pass
2. full PR CI passes
3. PR is merged to `main`
4. hosted demo is updated
5. the four financial behaviors above are verified in the hosted environment


## Batch 1B — Readiness and truthfulness

This batch addresses four original checklist items from the November 17 review.

| Checklist item | Status in this PR | Acceptance addressed |
| --- | --- | --- |
| #021 Policy/rule effective-date semantics | Implemented; automated test added; VPS verification pending | Payer/clinical configured-rule windows use service date; WORKFLOW rules remain evaluation-time based |
| #022 Missing authoritative code reference signal | Implemented; automated test added; VPS verification pending | Required ICD/CPT reference data absence creates an explicit blocking issue instead of an empty issue list |
| #061 Readiness/risk semantics | Implemented; UI regression added; VPS verification pending | Validation readiness and rules-based risk are labeled as distinct signals, not payer outcome probabilities |
| #062 Heuristic confidence labels | Implemented; automated/UI regression added; VPS verification pending | Fixed document/denial heuristics are labeled heuristic/model-reported rather than measured correctness probability |

### Program status after Batch 1B opens

- Closed and merged: #032, #039
- In progress in Batch 1B: #021, #022, #061, #062
- Still open: 94 checklist items
- #031 remains open and is intentionally deferred to the contract/reimbursement foundation work; related patient-responsibility safeguards were added earlier but do not satisfy #031's acceptance criterion.

## Batch 2A — Contract payer liability

| Checklist item | Status | Acceptance |
| --- | --- | --- |
| #031 | Merged in PR #233; VPS verification pending | Contract allowance, verified patient responsibility, and expected payer payment are separate sourced components; $150 allowance - $30 patient share = $120 payer liability |

## Batch 2C — Contract term provenance and approval

| Checklist item | Status in this branch | Acceptance addressed |
| --- | --- | --- |
| #034 | Merged in PR #235; automated + E2E coverage passed; VPS verification pending | Contract/schedule/amendment source documents are first-class; every executable fee term carries document/page-or-clause provenance and review metadata; unapproved extracted terms cannot price claims |

Safety behavior:
- newly ingested contract terms start PENDING
- approval requires a source document plus page or clause
- reviewer identity and review timestamp are stored
- pricing ignores non-approved/unprovenanced terms and returns CONTRACT_TERM_REVIEW_REQUIRED
- calculation snapshots retain term-level source and reviewer provenance


## Program status snapshot — 2026-11-20

### Fully merged implementation — 10 / 100

- #021 — policy/rule effective-date semantics
- #022 — unavailable authoritative code-reference signal
- #031 — contract allowance vs verified patient share vs expected payer liability
- #032 — strict payer/contract identity behavior
- #034 — source provenance + human approval for executable contract terms
- #039 — explicit zero-unit handling
- #041 — ERA service-line reconciliation to original submitted line identity
- #042 — payer-stated adjustment evidence kept separate from contract interpretation
- #061 — truthful readiness/risk semantics
- #062 — truthful heuristic/model signal labels

### Engineered but not merged

The following retained branches contain prior implementation work that must be reconciled with current `main` before being counted as done:

- #033, #035, #040 — contract applicability / ambiguity / truthful expected-payment basis
- #036 — percentage-of-Medicare / percentage-of-charge pricing
- #037 — reviewed modifier / multiple-procedure / bundling / lesser-of provisions
- #038 — institutional and alternative pricing support boundary
- #043, #044 — provider-level adjustments and append-only financial ledger

### Next recommended implementation

Rebuild #043/#044 from current `main` now that #041/#042 are merged, preserving the new ERA service-line reconciliation behavior.


## Batch 3B — Reconciled financial ledger foundation (2026-12-11)

| Item | State | Acceptance progress |
| --- | --- | --- |
| #043 | Proposed; CI pending | Normalize provider adjustments separately; persist batch-level PLB events without claim attribution. |
| #044 | Partial; CI pending | Append-only ledger and guarded first-post live ERA integration. Service tests cover partial payments, signed offsets and replay; subsequent live ERA posting and historic balance migration remain unimplemented. |

Safety: retain the existing posted-remittance lock; reject unknown monetary amounts and conflicting event replay. Do not fabricate opening balances. Full production event correlation, bank settlement verification, and hosted acceptance remain outstanding.

Program count: 10 merged, 8 additional items with prior or current branch work, 82 remaining outside these batches. Do not count #043/#044 as merged or complete until verified.


## Batch 3B follow-up — 2026-12-11

PR #246 merged with passing Automated Tests and CodeQL. #043 merged implementation (hosted verification pending); #044 partial, first-post ledger merged.

New correction guards branch requires a matching original claim payment, exact full reversal, and a single replacement after reversal. First-post route locks claim row and verifies stored cash matches ledger inside its transaction. No inferred opening balances.

Remaining #044: subsequent live ERA retrieval/posting, verified legacy balance reconciliation, transactional integration tests, hosted verification. Current count: 11 merged implementation, 89 not fully merged (including #044).


## Batch 3B subsequent ERA — 2026-12-14

#247 merged with green CI. New branch adds bounded discovery excluding already posted ERA transactions, positive subsequent posting for reconciled active recovery cases, cumulative recovery credit without shrinking original variance, and confirmed UI action. Reversals, replacements, ambiguous or incomplete searches, changed adjudication basis and unmatched legacy balances remain blocked for review. CI pending. #044 remains partial until live correction correlation, verified legacy balance handling and database integration acceptance are completed. 11/100 merged implementation.


## Contract intelligence reintegration — 2026-12-14

#251 merged with green CI; #044 remains partial. Proposed #033/#035/#040 batch adds contract applicability dimensions, rejects unresolved higher-ranked scopes and tied terms, retains #034 approval requirements, and distinguishes contract-derived, payer-stated and unknown expectations. CI and hosted acceptance pending. 11/100 merged implementation; no deployment.


## Advanced pricing reintegration — 2026-12-14

#252 merged with green CI (#033/#035/#040). Count 14/100 merged implementation. Active branch integrates #036 percentage Medicare/charge, #037 reviewed provisions, and #038 explicit manual-review-only institutional/alternative pricing. Golden calculations restored and priority ambiguity blocked. Fresh CI pending. Medicare reference locality is contract-selected, not independently verified against provider geography; production CMS reference ingestion/review and actual institutional pricing remain outside this batch. No deployment.


PR #253 merged with passing Automated Tests and CodeQL (cae3d258). Count: 17/100 merged implementation. #044 follow-up branch adds conservative CLP status 22 reversal classification, conflicting classification and replay evidence guards, and regression scenarios. Live correction correlation, verified historical reconciliation and database transaction acceptance remain open. No hosted deployment; fresh CI required.


## Behavioral health priority switch — 2026-12-14

PR #254 merged with passing Automated Tests and CodeQL at bf4fd205. Core remediation paused at 17/100; #044 remains partial. Resume live ERA correction correlation, verified historical balance reconciliation and database transaction/rollback/concurrency acceptance, then #045–#050 and #023–#030. Behavioral health is a separate seven-batch track; do not inflate the 100-fix count. BH01 documentation dashboard; BH02 configurable documentation requirements; BH03 clinical-to-billing handoff; BH04 authorization session/unit tracking; BH05 provider performance; BH06 staff productivity and payer-service analytics; BH07 synthetic end-to-end demo acceptance. BH01 first increment tracks existing clinical requests, not verified encounter signatures or all encounter inventory. Actual encounter-level status/evidence and acceptance remain open. No deployment.
