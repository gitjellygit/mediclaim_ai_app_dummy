# Claim AI MVP (v2) - Node + React + Postgres

> Development/demo application. Do not use real PHI or describe this build as
> production-ready until the deferred security/HIPAA gate is completed.

## Project handoff and continuity

PRISM does not rely on one long chat or one developer's local context as the
project memory. Before starting substantial work, read:

1. [PRISM master context](docs/PRISM_MASTER_CONTEXT.md)
2. [PRISM current state](docs/PRISM_CURRENT_STATE.md)
3. [PRISM 100-item remediation tracker](docs/PRISM_100_ITEM_REMEDIATION.md)
4. [PRISM architecture decisions](docs/PRISM_ARCHITECTURE_DECISIONS.md)
5. [PRISM chat/handoff protocol](docs/PRISM_CHAT_HANDOFF_PROTOCOL.md)

Then verify current `main`, open PRs, CI, and affected files live in GitHub.
GitHub is authoritative when a handoff snapshot is stale.

The current-state file is intentionally compact and should be refreshed after
meaningful merges, deployment changes, architecture decisions, or a change in
the active remediation batch.

## Development checkpoint — 2026-12-11

- Main: documentation handoff PR #242, Prettier patch/minor upgrade #243, and Textract SDK update #245 merged. Vite major upgrade #244 closed after automated test failure; revisit separately.
- Remediation: 10/100 merged; hosted acceptance not reverified.
- Active Batch 3B (#043/#044): branch `batch3/financial-ledger-reconciled` adds batch-level provider adjustments and an append-only first-post ERA ledger. Current PR requires fresh CI. It does not unlock already-posted remittances or migrate historic balances.
- Next: finish correlated subsequent-payment/reversal/replacement posting, legacy balance reconciliation, and transactional integration tests before closing #044; then reconcile retained contract batches.

- CI follow-up: ledger backend tests and production image passed; frontend audit blocked React Router 7.18.4 (GHSA-2rq8-3rm6-2w8f, GHSA-qhgm-jj2j-75wj). Updated router packages to 7.18.5; fresh CI verification required.

**Maintenance rule:** Each meaningful code or deployment PR must update this README checkpoint and the relevant current-state/tracker entries. Record tested/merged/deployed states separately; verify GitHub live before relying on a snapshot.

## Fresh local setup

### 1. Start PostgreSQL

From the project root:

```bash
docker compose up -d
```

### 2. Configure and start the backend

```bash
cd backend
cp .env.example .env
npm ci
npx prisma migrate dev
npx prisma generate
node prisma/seed.js
npm run dev
```

API: http://localhost:4000

The checked-in `.env.example` contains **local/demo-only** initial passwords:

- `admin@hospital.com` → `DEV_ADMIN_PASSWORD`
- `cashier@hospital.com` → `DEV_CASHIER_PASSWORD`
- `reception@hospital.com` → `DEV_RECEPTION_PASSWORD`

Change those values in your local `.env` if desired **before the first seed**.
The seed intentionally never overwrites an existing user's password. If your
database was already seeded with unknown/generated credentials, reset the local
database or use the approved account/password rotation flow rather than rerunning
the seed and expecting a password change.

When `NODE_ENV=test`, the Playwright-only synthetic accounts keep their fixed
test credentials so automated tests remain deterministic.

### 3. Start the frontend

```bash
cd frontend
npm ci
npm run dev
```

UI: http://localhost:5173

## Local testing

Backend:

```bash
cd backend
npm test
```

Frontend fast Playwright suite:

```bash
cd frontend
npm run test:e2e:fast
```

Synthetic E2E fixture routes require `E2E_TEST_MODE=true` and an ADMIN user.
Never enable those fixture endpoints in production.

## Current product areas

- Claim intake and claim detail
- Document upload, OCR/classification, duplicate detection and provenance
- Readiness/completeness and medical consistency
- Eligibility, prior authorization and Claim Journey
- Simulated payer/clearinghouse lifecycle
- Denial intelligence and appeal workflow
- Remittance and payment variance / underpayment recovery

## Security status

Section 8B hardening includes tenant isolation/RBAC, hardened sessions,
PHI-safe audit logging, transactional workflow protections, document provenance,
and secure document-storage support.

Local development/test may use `DOCUMENT_STORAGE_BACKEND=local`. Production
startup requires `DOCUMENT_STORAGE_BACKEND=s3`, `DOCUMENT_S3_BUCKET`, and
`AWS_REGION`. Document objects are written with server-side encryption
(SSE-KMS when `DOCUMENT_S3_KMS_KEY_ID` is configured; otherwise S3-managed
AES256) and are delivered through authenticated application routes rather than
public object URLs.

Production infrastructure must keep the document bucket private (S3 Block
Public Access / equivalent bucket policy), restrict IAM permissions to the
application role, enable appropriate encryption/key policies, logging,
retention/backup controls, and complete the deployment/compliance review before
real PHI is used. Engineering controls support HIPAA readiness but do not by
themselves constitute HIPAA certification.

## Database/client preparation

After pulling schema changes, prepare the backend before starting it:

```bash
cd backend
npm run db:prepare
```

`npm run dev` now runs this preparation automatically. This regenerates the
Prisma client and applies committed migrations before the development server
starts. Production deployments should run `npm run db:prepare` as a release
step (or use `npm run start:prepared` for single-instance deployments) before
serving traffic.

## Production payer safety

Real payer connectivity is fail-closed. Production Stedi is unavailable unless
both of these are configured:

```env
STEDI_PRODUCTION_API_KEY=<secret>
STEDI_PRODUCTION_PHI_CONFIRMED=true
```

`STEDI_PRODUCTION_PHI_CONFIRMED` is a deployment safety interlock confirming
that the deployment has explicitly approved PHI transmission to the configured
Stedi account. It is **not** proof of a BAA, HIPAA compliance, payer enrollment,
or legal approval.

Implemented Stedi application capabilities:

- 270/271 eligibility: test and production.
- 837P professional claim submission: test and production, subject to the production submission kill switch.
- 837I institutional claim submission: test mode is available, but production is separately disabled by default with `STEDI_PRODUCTION_837I_ENABLED=false` until the richer institutional mapping completes production validation.
- 276/277 real-time claim status: production only. Stedi test mode does not support real-time claim status; test 837s instead receive 277CA acknowledgments.
- 835 ERA/remittance discovery and posting: test and production.
- Prior authorization requirement: surfaced from eligibility/readiness, but
  authorization submission/status remains payer-specific. This integration does
  not advertise a generic Stedi prior-authorization transaction that it cannot
  actually perform.

Production 837 submission is generated server-side from trusted claim fields. Professional 837P is the first production-supported claim form; institutional 837I remains separately gated until its full production mapping is approved.
The browser cannot submit arbitrary 837 JSON. Before transmission, readiness
requires the applicable patient/subscriber identity, structured address,
provider NPI/TIN/taxonomy, claim filing code, diagnosis/service-line data, and
institutional admission/status codes. The Patient Control Number is persisted
before transmission and reused with the deterministic idempotency key on retry.

Additional safeguards:

- A LIVE claim is not marked submitted until the configured connector actually
  accepts the transmission request. Unsupported/unconfigured connectors fail
  closed instead of creating a false local submission.
- Stedi test connectivity and the test payer directory are refused when
  `NODE_ENV=production`.
- Only ADMIN users can attach/change an external payer connector on a claim.
- External payer calls time out after 15 seconds.
- 270/271, 837 acknowledgment, 276/277 and 835 application records persist
  normalized minimum-necessary data rather than raw payer bodies/X12.
- Browser-triggered ERA refresh uses the claim's persisted Patient Control
  Number; callers cannot request an arbitrary external Stedi transaction.
- One upstream 835 can be associated with multiple application claims;
  idempotency is enforced per transaction + claim.
- Dependent eligibility and 837 submission use subscriber identity rather than
  substituting the patient's identity.

Do not enable production payer connectivity until vendor agreements/BAAs,
Stedi account/payer enrollment, deployment security review, access controls,
logging, retention, incident response, and other applicable compliance
requirements are approved.

## Code quality commands

Both backend and frontend expose:

```bash
npm run lint
npm run format:check
npm run format
```

The repository intentionally does not mass-reformat existing code as part of production-hardening changes; formatting can be applied in isolated cleanup commits to keep functional reviews readable.
