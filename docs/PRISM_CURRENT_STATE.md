# PRISM current state

> **Snapshot date:** 2026-12-14
>
> This file is a handoff snapshot, not a substitute for live GitHub. At the start of every new session, verify `main`, open PRs, CI, and deployment state before acting.

## Current main

Snapshot main SHA:

```text
cab763a3277ba92f76c40a1b4d0b127ad46e53d6
```

Snapshot latest main commit:

```text
Contract intelligence (#252)
```

**Always re-check this live.**

## Active work at this snapshot

#252 merged with green CI. 14/100 merged implementation, #044 partial. Active advanced pricing branch `batch2/advanced-pricing-current` integrates #036–#038. Fresh CI pending; institutional and alternative methods remain manual-review-only, not automatically priced. No hosted deployment.

## Remediation items already merged

The following original 100-item checklist items have merged implementation:

- #021 — policy/rule effective-date semantics
- #022 — explicit unavailable authoritative code-reference signal
- #031 — contract allowance vs verified patient share vs expected payer liability
- #032 — strict payer/contract identity behavior
- #033 — scoped contract applicability
- #035 — ambiguous contract and fee term detection
- #040 — truthful expected payment basis
- #034 — source provenance + human approval for executable contract terms
- #039 — explicit zero-unit handling
- #041 — ERA service-line reconciliation to original submitted line identity
- #042 — payer-stated adjustment evidence kept separate from contract interpretation
- #043 — provider-level adjustments recorded separately as batch-level events
- #061 — truthful readiness/risk semantics
- #062 — truthful heuristic/model signal labels

These are implemented in `main`; hosted-demo verification may still be pending for individual items.

## Engineered work retained outside main

The following work was developed and tested in prior branches/PRs but is **not currently authoritative main behavior**. Do not assume it can be merged without reconciliation against current `main`.

### Contract applicability — #033, #035, #040

Retained branch:

```text
batch2/contract-applicability-rebased
```

Prior PR: #236 (closed during PR cleanup)

Scope:

- contract applicability by product/group, network, provider TIN, and place of service
- ambiguous contract / fee-schedule match detection
- contract-verified vs payer-stated vs unknown expected-payment basis

The prior branch had successful Automated Tests and CodeQL before later `main` changes created integration conflicts.

### Percentage pricing — #036

Retained branch:

```text
batch2/medicare-charge-pricing-stacked
```

Prior PR: #237 (closed during PR cleanup)

Scope:

- percentage-of-Medicare
- percentage-of-charge
- explicit schedule year/locality/effective dates
- reviewed pricing-term provenance
- cent rounding and fail-closed missing inputs

### Contract provisions — #037

Retained branch:

```text
batch2/contract-provisions-stacked
```

Prior PR: #238 (closed during PR cleanup)

Scope:

- modifier percentage
- multiple-procedure reduction
- bundling exclusion
- lesser-of-charge
- explicit manual review for unsupported/unapproved provisions

### Institutional / alternative pricing scope — #038

Retained branch:

```text
batch2/institutional-pricing-scope-stacked
```

Prior PR: #239 (closed during PR cleanup)

Scope:

- explicit support boundary for institutional fee schedule, case-rate, per-diem, capitation, and value-based methods
- unsupported methods route to contract review instead of approximate pricing

### Financial ledger — #044 remaining

PR #246 supersedes the retained #241 foundation. Current work adds correlation and balance guards; remaining acceptance requires safe subsequent live ERA posting, verified historical reconciliation and transaction-level integration tests.

## Repository cleanup state

At this snapshot the intent is to keep **only one active focused PR at a time**.

Old stacked/conflicted PRs were closed rather than force-merged. Their code branches were intentionally retained for later reconstruction/reconciliation.

## Recommended next sequence

1. Complete #044 correlation/balance guards and subsequent ERA posting.
2. Verify transactional integration and historical reconciliation before marking #044 complete.
3. Reintroduce contract work from retained branches in small order:
   - #033/#035/#040
   - #036
   - #037
   - #038
4. Continue the 100-item remediation program with the next unimplemented payment/reconciliation items.

## Hostinger

Hostinger remains demo/UAT synthetic-only.

Before any hosted update:

1. verify current `main`;
2. use the backup-first release procedure in `docs/DEMO_DATA_AND_RELEASES.md`;
3. apply committed migrations;
4. check `/health/ready`;
5. verify synthetic client-demo flows;
6. update this file's deployment section if the hosted state materially changes.

## New-session instruction

A fresh PRISM work session should begin with:

> Read `docs/PRISM_MASTER_CONTEXT.md`, `docs/PRISM_CURRENT_STATE.md`, `docs/PRISM_100_ITEM_REMEDIATION.md`, and relevant architecture decisions. Then verify current GitHub `main`, open PRs, CI, and affected files live. GitHub is authoritative if documentation is stale. Continue from the next incomplete checklist item without rebuilding already-merged work.

## CI follow-up — 2026-12-11

PR #246 passed backend tests and CodeQL but failed the frontend production audit on React Router 7.18.4. Router and router-dom were updated to 7.18.5 with matching published lockfile metadata. Fresh Automated Tests and CodeQL passed; #246 merged. No deployment.


PR #253 merged with passing Automated Tests and CodeQL (cae3d258). Count: 17/100 merged implementation. #044 follow-up branch adds conservative CLP status 22 reversal classification, conflicting classification and replay evidence guards, and regression scenarios. Live correction correlation, verified historical reconciliation and database transaction acceptance remain open. No hosted deployment; fresh CI required.


## Behavioral health priority switch — 2026-12-14

PR #254 merged with passing Automated Tests and CodeQL at bf4fd205. Core remediation paused at 17/100; #044 remains partial. Resume live ERA correction correlation, verified historical balance reconciliation and database transaction/rollback/concurrency acceptance, then #045–#050 and #023–#030. Behavioral health is a separate seven-batch track; do not inflate the 100-fix count. BH01 documentation dashboard; BH02 configurable documentation requirements; BH03 clinical-to-billing handoff; BH04 authorization session/unit tracking; BH05 provider performance; BH06 staff productivity and payer-service analytics; BH07 synthetic end-to-end demo acceptance. BH01 first increment tracks existing clinical requests, not verified encounter signatures or all encounter inventory. Actual encounter-level status/evidence and acceptance remain open. No deployment.

BH01 local UAT follow-up: matched Claim Journey page spacing and header; added explicit opt-in local-only synthetic seed with 12 claim-linked documentation requests. Existing records preserved; no encounter/signature verification implied. Fresh CI required.

BH01 assignment follow-up: explicit team lead, separate clinical request team/owner, dashboard direct assignment, active clinical member filtering, manager/lead authorization, shared claim dialog team-first spacing. New migration required. Claim ownership remains separate; broader claim assignment authorization/legacy routes need review. Fresh CI required; no deployment.

BH01 Operations UAT follow-up: read-only user and team tables, explicit edit/save/cancel dialogs, team lead errors with safe codes and protection against invalidating current lead via user edit. Local failure root cause unconfirmed without logs. Fresh CI required; no deployment.

Behavioral health checkpoint: #255 and #256 foundations merged (6893836). Full BH01 encounter inventory/signature tracking and BH02 structured evidence requirements remain open. BH03 initial advisory billing handoff assessment is intentionally read-only and never authorizes billing; no duplicate claim creation or submission. Core remediation paused at 17/100, #044 partial. Fresh CI required. No deployment.

BH04/BH05 consolidation increment: manual authorization quantity and visit ledger, serializable writes, per-case replay protection, manager-only utilization and clinical request performance. No automatic encounter linkage, corrections/reversals, shared payer authorization identity, verified provider attribution or EHR sync yet. Fresh CI and UAT required. No deployment. BH01-03 full acceptance remains open.

BH06 foundation: tenant-scoped manager workload and payer/service claim-cohort analytics; explicit all-claim scope, capped cohort, no line-payment allocation or reconciled recovery claims. BH04/05 PR #258 merged 323fd42. BH07 and full acceptance remain open. No deployment.

BH07: #259 merged 5a5b8a5. Local synthetic fixture seed and browser/API integrated smoke test submitted. Full behavioral health acceptance gaps recorded in docs/PRISM_BH_ACCEPTANCE.md. No deployment; CI and local UAT pending.
