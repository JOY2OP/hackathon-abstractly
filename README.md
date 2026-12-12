# Abstractly

Abstractly converts commercial lease PDFs into a source-backed Excel workbook. Checkout authorizes the maximum batch amount and captures only for leases that pass validation. New batches use one-time graduated demo rates: **$10 for the first success, $5 each for the next two, $1 each from the fourth**.

## Implemented flow

1. Upload 1–50 PDFs, up to 20 MB each and 250 MB per batch.
2. Redirect to Stripe-hosted Checkout for the graduated total if every uploaded PDF passes.
3. After the signed webhook reports `requires_capture`, process leases five at a time.
4. Send each PDF to the OpenAI Responses API with Structured Outputs.
5. Verify mandatory fields, 8/12 field coverage, page numbers and evidence against locally extracted page text.
6. Generate one workbook per PDF with `Lease Abstracts`, `Rent & Critical Dates`, and `QC & Sources` tabs.
7. Recalculate the graduated total using the number that passed and capture it. Cancel the authorization when none pass.
8. Unlock the per-file downloads after payment succeeds or an all-failed batch is canceled without a charge. Paid batches get an itemized Stripe invoice for the captured amount. Full captures attach the PaymentIntent directly. Partial captures record the verified Checkout payment as paid on the invoice and store the original payment and charge IDs in its metadata.

Each download keeps the PDF’s source name and adds `_abstracted` (for example, `mcdonalds_lease.pdf` becomes `mcdonalds_lease_abstracted.xlsx`). Failed leases get an Excel validation report.

This is an AI-assisted first pass, not legal advice. A human review workflow is future scope.

## Local setup

The project reads existing `OPENAI_API_KEY`, `STRIPE_SECRET_KEY`, and `STRIPE_PUBLISHABLE_KEY` values from `.env`. Local-only settings are in the ignored `.env.local`.

`STRIPE_SECRET_KEY` must be a server-side sandbox key beginning with `sk_test_` (or an appropriately permissioned `rk_test_` restricted key). A `pk_test_` publishable key cannot create Checkout Sessions.

The connected Stripe sandbox contains:

- Product: `Abstractly Lease Abstraction` (`prod_VmzQ5kCUTk1FnZ`)
- New batches use three one-off Stripe catalog Prices with the lookup keys `abstractly_lease_first_v1`, `abstractly_lease_next_two_v1`, and `abstractly_lease_four_plus_v1`. Abstractly assigns quantities to those bands and saves the Stripe IDs and rates with each batch. Checkout and the invoice use the saved IDs.
- When an older flat-rate batch needs a new Checkout Session, it uses the original rate saved with the batch.

Install and start the application:

```powershell
npm install
npm run dev
```

In a second terminal, forward signed Stripe sandbox events:

```powershell
npm run stripe:listen
```

If Stripe prints a new `whsec_...` secret, replace `STRIPE_WEBHOOK_SECRET` in `.env.local`, then restart Next.js.

Open `http://localhost:3000`, sign up with a test email address, and upload a batch. Signup creates a Customer in the configured Stripe sandbox. Checkout reuses that Customer on future batches. Use Stripe test card `4242 4242 4242 4242`, any future expiry, and any three-digit CVC.

The workflow stays on the `/` dashboard, with Stripe-hosted pages for Checkout and paid invoices. Active batches use a `?batch=...` query parameter, and legacy `/batch/...` links redirect back to the dashboard.

Overview shows the signed-in account’s spending and validation results. Invoices lists that account’s batches and links to paid Stripe invoices. Signing in moves any guest batches the current browser already owns to the signed-in account.

The dashboard polls every four seconds only while work is active, slows to ten seconds in a background tab, and stops at a terminal state. Polling lets the browser discover asynchronous server-side progress after Stripe redirects back; server and browser progress messages use the `[Abstractly]` prefix so they are easy to filter in the terminal or DevTools console.

## Deploy on Railway

1. Create a service from this GitHub repository using the repository root and the Railpack builder. `railpack.json` selects Node 22 and runs `npm run start`. Railpack detects `npm run build`, and Next.js listens on Railway's assigned `PORT`.
2. Attach a persistent volume to the service at `/app/.data`. This stores the SQLite database, PDFs, and generated workbooks. A new volume starts empty.
3. Generate a public HTTPS domain. In the service's Variables tab, set `APP_URL` to that full URL. Add `OPENAI_API_KEY`, `STRIPE_SECRET_KEY` for your Stripe sandbox, and an `APP_SESSION_SECRET` of at least 32 random characters. Set `OPENAI_MODEL` if you use a model other than the default in `.env.example`.
4. In the same Stripe sandbox as your catalog Prices, add a webhook destination at `https://<your-railway-domain>/api/stripe/webhook`. Select snapshot events and add the event types below. Set `STRIPE_WEBHOOK_SECRET` in Railway to the new destination's signing secret. The localhost CLI listener has its own signing secret.

```text
checkout.session.completed
checkout.session.async_payment_succeeded
checkout.session.async_payment_failed
checkout.session.expired
payment_intent.amount_capturable_updated
payment_intent.succeeded
payment_intent.canceled
payment_intent.payment_failed
```

## Verification

```powershell
npm test
npm run lint
npm run build
```

The prototype intentionally uses local SQLite and filesystem storage under `.data/`. Uploaded PDFs and workbooks have a 24-hour logical expiry; automated cleanup is not run while the local server is stopped.

## Security notes

- `.env`, `.env.local`, `.data`, and build output are ignored.
- Stripe and OpenAI calls are server-side only.
- Webhook signatures are verified against the raw body.
- Passwords use salted scrypt hashes. SQLite stores only a hash of each session token, and the browser receives the token in an HTTP-only cookie.
- Checkout creation, capture and cancellation use stable idempotency keys.
- Never use the sandbox keys in a client bundle or commit them to source control.
