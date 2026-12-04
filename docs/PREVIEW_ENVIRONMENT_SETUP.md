# Preview environment setup

This document configures the Phase 5 Worker Preview without touching Production resources.

## 1. D1 database

Dedicated Preview D1 database:

- Name: `nutritrack-ai-preview`
- ID: `8fbb378c-c5e6-4959-949d-ed7518b960bb`

The Worker Preview binding is configured in `wrangler.jsonc` under `previews.d1_databases`. The Production binding remains at the top level and points to `nutritrack-ai-usage`.

D1 migrations use the separate `wrangler.preview-migrations.jsonc` file. It defines `PREVIEW_DB` and points to the same Preview database ID. Keep these two IDs aligned whenever the Preview database is replaced.

From the repository root, on `feature/phase5-product-maturity`, run:

```bash
npx wrangler d1 migrations list PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
npx wrangler d1 migrations list PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
```

Review the database name and ID shown by Wrangler before confirming the apply operation. The expected migrations are:

- `0001_ai_usage.sql`
- `0002_entitlements_demo.sql`
- `0003_razorpay_plans.sql`
- `0004_session_revocations.sql`

Never run the Preview migration command with the production `wrangler.jsonc` configuration or the Production database binding.

## 2. Worker Preview secrets

Worker Preview secrets are not inherited from Production. Set these on the Preview named `feature-phase5-product-maturity`:

```bash
npx wrangler preview secret put GEMINI_API_KEY --name feature-phase5-product-maturity
npx wrangler preview secret put SESSION_REVOCATION_SECRET --name feature-phase5-product-maturity
npx wrangler preview secret put RAZORPAY_API_KEY --name feature-phase5-product-maturity
npx wrangler preview secret put RAZORPAY_SECRET --name feature-phase5-product-maturity
npx wrangler preview secret put RAZORPAY_WEBHOOK_SECRET --name feature-phase5-product-maturity
```

Use a Gemini key intended for development/testing and Razorpay **Test Mode** credentials only. Configure a separate Razorpay Test Mode webhook endpoint pointing to the Preview Worker's `/api/razorpay-webhook` URL, and use that endpoint's webhook secret for `RAZORPAY_WEBHOOK_SECRET`. Do not copy Live Razorpay credentials or webhook secrets into Preview.

The `SESSION_REVOCATION_SECRET` must match the secret used by the Preview Firebase Cloud Function when it calls the Preview Worker's `/api/internal/session-revoked` endpoint. Do not reuse the Production value.

## 3. Firebase isolation (required before real account-data testing)

The current Preview Worker variable `FIREBASE_PROJECT_ID` is set to `nutritrack-ai-6337e`, and the frontend Firebase configuration is supplied through build-time `VITE_FIREBASE_*` variables. This is the same Firebase project currently referenced by the application. D1 isolation alone does not isolate Firebase Authentication or Firestore data.

Before testing with accounts or data that must remain separate from Production, create a dedicated Firebase Preview project and:

1. Enable Google Authentication and add the Preview hostname to Firebase Authentication's authorized domains.
2. Create a Firestore database and deploy the repository's Firestore security rules.
3. Configure the Preview build's `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID` with values from that Preview project. Also set the optional messaging sender ID and storage bucket if the app uses them.
4. Change `previews.vars.FIREBASE_PROJECT_ID` in `wrangler.jsonc` to the Preview Firebase project ID.
5. Deploy the `revokeMySessions` Cloud Function to the Preview Firebase project. Configure its `NUTRITRACK_WORKER_URL` to the Preview Worker URL and its `WORKER_INTERNAL_SECRET` to the same value as the Preview Worker's `SESSION_REVOCATION_SECRET`.
6. Verify Google sign-in, Firestore rules, session revocation, and cross-device sync using test accounts only.

Do not use the Production Firebase project for Preview account-data testing unless you explicitly accept that Preview and Production will share Authentication and Firestore data.

## 4. Preview deployment and smoke test

After migrations, Preview secrets, and Firebase Preview configuration are ready:

```bash
npx wrangler preview --name feature-phase5-product-maturity
```

Confirm the deployed Preview uses the Preview D1 binding and Preview Firebase project. Then test sign-in, AI analysis, usage counters, entitlement creation, meal save/sync, session revocation, and Razorpay Test Mode checkout/webhooks.

## 5. Production safety

- Do not run `wrangler deploy` as part of Preview setup.
- Do not change top-level Production D1 settings while configuring Preview.
- Do not put Production payment credentials or Production session secrets into Preview.
- Do not run destructive tests against Production accounts or databases.
- Preview URLs are publicly accessible by default; use Cloudflare Access if the Preview contains private or sensitive test data.
