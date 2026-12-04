# Phase 5 — Product maturity, reliability, and intelligence

Status: approved to begin
Working branch: `feature/phase5-product-maturity`
Base: `feature/global-nutrition-tracking` (Phase 4 integration branch)
Scope: production readiness, trustworthy nutrition insights, usability, and operational quality.

## Context and current baseline

Phase 4 has delivered the global nutrition foundation: country-aware prompts, a versioned 40-field nutrient schema, coverage-aware trends, saved analysis snapshots, photo/product research, meal history, and analytics controls.

The latest Phase 4 branch head at Phase 5 kickoff is `2223d8aa2795ab98483394ad9490ea6e753305b8`. GitHub Actions reported successful completion of both the Phase 4 checks and Build check for that commit. This confirms the repository workflows passed; it does not replace signed-in Preview, payment-provider, or cross-device acceptance testing.

Phase 4 PR #7 and the earlier feature PRs are intentionally being retained as branch/PR checkpoints rather than merged individually. The user plans to keep this staged branch structure for rollback and create one final Production PR when ready. Phase 5 is based on the Phase 4 integration branch; preserve that strategy and do not merge or retarget the existing PRs unless the user explicitly changes the plan.

## Product goals

1. Make the existing account, nutrition, billing, and synchronization flows safe to operate and easier to verify.
2. Improve user-facing nutrition insights without presenting estimates as clinical measurements or diagnoses.
3. Make everyday logging, review, correction, and analytics workflows clearer and more accessible.
4. Improve AI analysis quality, failure handling, and cost predictability.
5. Establish operational checks that catch regressions before Production.

## Workstreams and acceptance criteria

### 5.0 Release safety and environment integrity — first priority

**Preview D1 setup:** The Preview binding is configured in `wrangler.jsonc`, and `wrangler.preview-migrations.jsonc` points the migration CLI at that same Preview database. Before deploying Preview, list pending migrations with the Preview migration config, review them, then apply them with that same config. This avoids accidentally applying migrations to the top-level Production database. Cloudflare documents this separate migration-config pattern for isolated Preview databases. <https://developers.cloudflare.com/workers/previews/resources/>

- Provision a dedicated Cloudflare D1 database for Preview; Preview and Production must never share usage, entitlement, demo, payment, or session-revocation records.
- Update Wrangler configuration only after the dedicated Preview database ID is supplied and verified. Confirm migrations are applied independently to Preview and Production.
- Verify Firebase/Firestore Preview and Production project separation, Worker secrets, Razorpay Test Mode credentials, webhook configuration, and session-revocation secrets. No Live payment credentials in Preview.
- Confirm GitHub Actions run unit tests, build the app, validate the Worker bundle, and fail on required checks. Security audit findings must be visible and triaged; do not silently treat an audit failure as a pass.
- Add or document a repeatable signed-in Preview acceptance checklist covering first sign-in, data migration, meal create/edit/delete, backup export/import, two-device sync, stale-device behavior, session revocation, account deletion, demo limits, quotas, subscription checkout/webhooks, and failure/refund paths.
- Verify that the latest Preview deployment actually serves the tested commit. Record deployment URL, commit SHA, environment, and test outcome.
- Do not merge or deploy to Production until environment isolation and the critical acceptance tests pass.

### 5.1 Trustworthy nutrition insights

- Introduce insight cards only where logged data coverage is sufficient; show the observation window and coverage beside each insight.
- Distinguish a recurring pattern from a single-day observation. Never infer a deficiency or medical condition from food logs.
- Explain that AI-estimated values and partial meal records can materially affect conclusions.
- Avoid generating a recommendation when required profile, nutrient, reference, or coverage information is unavailable.
- Keep reference targets jurisdiction- and profile-aware; show source and limitations, and do not fabricate unsupported targets.
- Provide actionable, non-medical suggestions that users can review rather than silently changing goals or records.
- Add deterministic tests for insight thresholds, sparse data, missing values, mixed provenance, and date-window boundaries.

### 5.2 Meal logging and review experience

- [ ] Review text size, contrast, spacing and navigation across Dashboard, Logger, History, Analytics, Goals, Billing and Settings. Check phone widths and 200% zoom, remove repeated instructions and keep primary actions easy to find.
- Audit the full path from starting a log through analysis, correction, saving, history review, and editing.
- Make portion assumptions and clarification prompts easy to understand and resolve.
- Ensure edits are explicit, reversible where appropriate, and reflected consistently in totals, trends, and synchronized devices.
- Improve loading, retry, empty, offline, validation, and error states without losing an in-progress meal.
- Verify responsive behavior and accessible labels, keyboard navigation, focus handling, and readable chart labels.
- Preserve existing meal snapshots and backward compatibility; no destructive schema migration without a migration and rollback plan.

### 5.3 AI quality, resilience, and cost controls

- Build a small, versioned evaluation set of representative local/international meals, packaged foods, ambiguous portions, and poor-quality images.
- Evaluate structured-output validity, missing/unknown handling, portion assumptions, item totals, and source attribution. Do not optimize for confident-looking output.
- Verify retry and timeout behavior, provider 429 handling, usage refunds on failed analyses, idempotency, and clear user feedback.
- Measure approximate request size and token/cost patterns before changing model routing or prompts.
- Keep provider keys server-side and retain strict server-side authentication, quota, rate-limit, and attachment validation.

### 5.4 Observability and maintenance

- Define actionable alerts/log signals for elevated Worker errors, Gemini provider failures, quota/refund anomalies, webhook verification failures, and session-revocation failures.
- Ensure logs avoid API keys, authorization tokens, payment credentials, unnecessary personal data, and meal-photo contents.
- Document incident checks, environment configuration, migrations, backup/restore, and safe rollback.
- Review dependency advisories and update dependencies deliberately with regression testing.

## Delivery sequence

1. [x] Obtain a dedicated Preview D1 database ID and add matching Preview and migration bindings; apply and verify migrations, then complete remaining environment and release-safety checks.
2. [ ] Complete signed-in Preview acceptance testing for account, sync, deletion, session, quota, and billing flows.
3. [ ] Audit and improve meal logging/review UX, with regression tests.
4. [ ] Design and implement coverage-aware, non-diagnostic nutrition insights.
5. [ ] Add AI evaluation fixtures and resilience/cost tests.
6. [ ] Complete observability, privacy-safe logging, documentation, and Production readiness review.

## Engineering guardrails

- Work on this Phase 5 branch; do not commit Phase 5 changes onto the Phase 4 branch.
- Preserve the user's staged-branch strategy: feature branches and their draft PRs are intentional checkpoints for review and rollback, not a queue that must be merged individually.
- Keep Phase 5 based on `feature/global-nutrition-tracking`; do not merge or retarget PRs #1–#7. When the user decides the product is ready, prepare one final Production PR from the agreed integration branch to `main` after reviewing the complete diff and dependency history.
- Never use the Production D1 database for Preview or testing.
- Never use live Razorpay credentials or real payment capture in Preview.
- Preserve Firebase authentication, Firestore rules, Worker-side provider secrets, D1 quotas, session revocation, and account deletion.
- Preserve unknown nutrient values as unknown; do not coerce missing data to zero.
- Do not present food-log estimates as laboratory measurements, medical diagnoses, or proof of nutrient deficiency.
- Any data-model change needs migration, backward compatibility, tests, and a rollback strategy.
- Production deployment requires explicit user approval after the acceptance checklist is complete.

## Current known blockers and observations

- Wrangler Preview now has its own D1 binding: `nutritrack-ai-preview` (`8fbb378c-c5e6-4959-949d-ed7518b960bb`). The default top-level D1 binding remains `nutritrack-ai-usage` (`74007f8b-3706-4bb8-993e-677db7956ff9`) for Production. `wrangler.preview-migrations.jsonc` separately targets the Preview database for safe migration operations. Preview migrations still need to be applied and the deployed Preview binding verified.
- To apply Preview migrations from the Phase 5 branch, run: `npx wrangler d1 migrations list PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc`, inspect the pending migrations, then run `npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc` and confirm. Do not use the default `wrangler.jsonc` for this migration command, because its top-level D1 binding is Production.
- The Phase 4 PR chain is intentionally draft/open as staged rollback checkpoints. Do not treat its open state as a release blocker; preserve the user's plan to create one final Production PR later.
- The latest recorded GitHub Actions runs for Phase 4 commit `2223d8a` completed successfully. Signed-in Preview verification, actual two-device acceptance, and live deployment-to-commit confirmation remain separate tasks.
- The repository README on the Phase 4 branch describes the newer Firebase/Worker/D1 architecture; do not replace it with the older README content from `main`.


## Preview environment setup reference

See `docs/PREVIEW_ENVIRONMENT_SETUP.md` for the exact D1 migration commands, Preview-only Worker secrets, Firebase isolation requirements, Razorpay Test Mode webhook setup, and smoke-test sequence. D1 isolation is configured in source; the remote migrations and external Firebase/Cloudflare/Razorpay setup still require operator execution.
