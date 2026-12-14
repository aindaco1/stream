# Live viewer payments

**Hosted checkout in 0.3.1.** Live marketplace checkout is enabled. Viewer payments are in USD. The current `worldwide` setting applies to buyers. Filmmaker onboarding uses a separate [country list](../src/payout-countries.js) and requires Stripe approval. The [release checks](release-evidence/v0.3.1.md) included bank authentication in the Stripe sandbox. A live charge, signed event delivery, transfer and payout each need separate evidence.

If a viewer asks whether they’ve paid, have them choose **Check payment** in the original player before trying again. For a cramped or blocked form, **Open checkout in a new tab** continues the same order. Keep the first tab open while the bank checks the card. See [how the two tabs work](embed-compatibility.md#finish-the-same-order).

A private screening consumes a screening allowance and creates no Stripe order, coupon use, payout or revenue. A fully discounted public checkout still creates a completed order. Program starts, member plays, file deliveries and ZIP deliveries are independent of the sales ledger. Use the operator reconciliation report for settlement and the [release checklist](release-evidence/v0.3.1.md) for cutover.

Use a separate live ledger, credential vault and playback signing secret. The application rejects a sandbox ledger in live mode and does not carry over sandbox sellers, orders or viewer access. Set the viewer origin to `https://watch.streamyourfilm.com`. The operator’s Stripe secret stays on the server.

## Open sales

These are provisioning and recovery steps. The [full Worker](origin-cloudflare.md#enable-the-full-app) sets live mode and marketplace checkout in the container. Keep both event destinations and the existing ledger when updating the app.

1. Connect the live platform and give Stream its matching live secret and publishable keys. Set `STRIPE_CONNECT_LIVE=1` and `STREAM_STRIPE_TAX_MODE=marketplace`. Filmmakers complete live Connect onboarding separately.
2. Configure enabled, signed Stripe event destinations for both account scopes. Platform events go to `https://watch.streamyourfilm.com/checkout/platform-webhook`. Connected-account events go to `https://watch.streamyourfilm.com/checkout/webhook`. Supply the respective secrets as `STRIPE_PLATFORM_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET`. The supported event names are exported as `viewerWebhookEvents` in `src/viewer-checkout.js`. Use Stripe’s event delivery log to verify each destination.
3. Confirm Stripe Tax is active and the operator’s live registrations are recorded. With the live service environment loaded, run `node scripts/check-live-stripe.js`. It reads the account, active registrations, webhook configuration and fee-report availability. The final signature check requires an actual signed event. The command only makes GET requests.
4. Set `STREAM_SALES_TERRITORIES=worldwide` for worldwide sales once approved. Viewers can buy wherever Stripe accepts their payment. The viewing-location step checks New Mexico addresses for a local rate. Other orders use Stripe Tax on the address collected in Checkout. Unresolved New Mexico locations use Stripe’s viewing-address field. Confirm enabled live registrations cover the locations where the operator must collect. Stripe Tax Basic calculates collection. The operator remains responsible for registrations, filing and remittance.
5. To pause new purchases or rentals, set `STREAM_SALES_TERRITORIES=closed` and verify the running [viewer configuration](origin-cloudflare.md#enable-the-full-app). Keep the keys, event destinations and ledger attached. Stream marks outstanding open sessions for expiration and reconciles payments already submitted. Confirm Stripe has expired the outstanding sessions. Existing purchases and unexpired rentals retain access.

The same setting accepts a comma-separated list of approved countries. Stripe constrains its viewing-address form to those countries. `US-NM` restricts new purchases to a New Mexico address whose tax district Stream can verify before opening Checkout.

## Settlement

A card payment that Stripe confirms unlocks the film immediately. The filmmaker’s transfer waits for verified card fees and their confirmed share of Stripe Tax Basic. The scheduled Worker wakes the container when a payment needs reconciliation. The private maintenance route polls Stripe for pending itemized fees, imports matching transactions, and retries transfers.

### Platform tip fees

For new marketplace orders, compare fees on the whole payment with fees on the film plus its sales tax. The tip already includes its own tax. At standard U.S. rates we round each calculation independently and leave the 30¢ fixed charge on the film. A $10 film with 80¢ sales tax costs the filmmaker 61¢ for processing and 5¢ for Tax Basic, with or without a $1 tip. Stream pays the extra 3¢ and 1¢ when tipped. The viewer pays the same checkout total as before.

When a confirmed fee differs from the standard calculation, Stripe gives us the combined fee. We allocate its variable portion by the tip’s share of the payment, rounding the tip’s cost up to the next cent. We assume the same 30¢ fixed card fee, capped at the confirmed fee. Tax calculation has no fixed component. This is an allocation when exact custom rates are unavailable.

Keep the full provider fee for reconciliation. An inline Tax Basic fee comes out of the charge fee once, before allocating card fees. The dashboard and transfer both use the filmmaker’s portion. A null `tipCardFeeCents` preserves the earlier terms for orders already opened and for the direct-charge sandbox. When migrating from the old split, stop old checkout and transfer workers first. Before rolling back across that change, stop new sales and settle or cancel open orders using the new rule.

### Check the platform report

Compare **Stream income** and **Filmmaker net** with the order ledger. The income chart assigns settled tips to the payment date in UTC, after tip tax and incremental fees. Unconfirmed fees, refunds, revoked orders and unresolved or lost disputes can move a sale out of that number. Use monthly reconciliation for settlement and the New Mexico export for the local filing period. A screening or homepage demo should never add an order.

### Fee confirmation

For an automatic-tax order, fee data can take up to 96 hours after the fee affects the balance. Stream checks the itemized report by the UTC day the fee originated. Missing or ambiguous rows leave the transfer pending. Grant reporting access for the platform to read the report type and results and request report runs. Inspect the report in the Stripe Dashboard if an order remains pending. [Stripe Fees report](https://docs.stripe.com/reports/all-fees)

For an operator-reviewed import, run `npm run tax:fees -- import ACCOUNT ITEMIZED.csv` from the configured operator runtime. To list unresolved orders use `npm run tax:fees -- pending ACCOUNT`. Confirm zero only with evidence from a completed Stripe report. The New Mexico manual-tax path records a zero Stripe Tax Basic fee at checkout and can settle as soon as Stripe confirms the card fee. Use Stream’s New Mexico reporting instructions for those transactions. [New Mexico reporting](new-mexico-grt.md)

For the first genuine purchase, match the order to its paid Checkout Session, successful charge and connected-account destination. Confirm that the filmmaker’s transfer is tied to the original charge after the actual fees arrive. A later bank payout has its own Stripe status.

The live super-admin dashboard links **Review pending Stripe Tax fees** when an automatic-tax charge is waiting. Select a charge and enter the completed incurred-at Fees report ID. Stream retrieves that report from the live platform account and matches the transaction. If you separately verified a zero fee in Stripe, the checkbox records that decision with your operator identity, timestamp and report ID. For a zero decision the report must include the charge date and have been created at least four days after payment.

When a filmmaker transfer has waited more than four days since payment for confirmed card or Tax Basic fees, **Review overdue fees** appears in the super-admin overview. It opens the oldest affected transfers first. Confirm tax fees using the existing report procedure. For missing card fees, follow the payment link to Stripe. Settled and adjustment-held transfers drop out of this alert.

In **Monthly sales reconciliation**, select a completed Mountain-time month and choose **Reconcile sales**. If Stripe is preparing the export, use **Check report status**. The table and downloadable CSV combine paid Stream marketplace orders from the ledger with Stripe’s unfiltered itemized tax export and the manual New Mexico orders. The export supplies buyer locations and verifies automatic checkout totals. A zero-tax sale still counts. Successful Stripe refunds appear in their creation month, including refunds of older purchases. Sales include tips before tax, and refund dollars include tax. The report links payments with missing locations or differences for review. Reconcile other Dust Wave sales channels separately. The platform key needs Tax Transaction Reports, report-file access and read access to refunds. [Stripe Tax report schema](https://docs.stripe.com/reports/report-types/tax)

For New Mexico filing, choose the reporting month in the live super-admin overview and select **Download totals**. The CSV uses New Mexico calendar months, reports paid film and tip receipts net of included tax, and separates the tax on each. Combine these manual district totals with Stripe's automatic-tax records and review flagged disputes or adjustments. The export sends no filing or payment.

## Expired coupon holds

Enable `checkout.session.expired` on both existing live destinations listed under **Open sales**. In Stripe Workbench, edit each destination’s event selection and add it alongside the existing events. Run `node scripts/check-live-stripe.js` with the live viewer environment. It exits unsuccessfully if either destination lacks a required event. Both `platformWebhookEnabled` and `connectWebhookEnabled` should be true.

When Stripe delivers an expiration, Stream checks the Checkout Session in the matching account and releases the reserved use once Stripe confirms expiry. Closing a browser tab leaves the session open. If delivery is missed, the existing 15-minute maintenance check picks up holds at least 24 hours old and reconciles them with Stripe. To verify a real delivery, match a future expired Checkout Session to its successful delivery in the destination’s event log.

On November 25, 2026 (Mountain time), Stripe’s API showed 15 subscribed events on each live Stream destination, including `checkout.session.expired`. The deployment check passed for both account scopes.

## Rehearsal evidence, November 21, 2026

After restarting the sandbox viewer, an unauthenticated Helium session stopped *Shorts test* at exactly 10 seconds and displayed both offers. A separate paid sandbox rental started at the intro in 2.56 seconds. Playback resumed after seeking to 92 seconds in 0.69 seconds and back to 24 seconds in 0.98 seconds. The viewer moved through all five titles, retained English captions on returning to the subtitled title, and fetched 44 paid segments with no recorded player errors, stalls or dropped frames. This used the open-web rehearsal tunnel and an existing Stripe sandbox rental.

The inline checkout browser suite passed five desktop/mobile viewport sizes, including the keyboard-sized embed. Synthetic live-mode tests covered a paid purchase, access, transfer settlement, incorrect object modes, separation of state and signing keys, and signed webhooks. The first genuine live sale and bank payout still require production verification.

## Production verification, November 21, 2026

The deployed viewer and filmmaker workspace passed their readiness checks. The media process decoded its test frame after a cold start and reported the worldwide checkout setting. The restricted Stream key confirmed that the platform can charge and pay out, that New Mexico is its active Stripe Tax registration, and that the itemized fee report is available.

Stripe opened a live inline Checkout Session for a $2 rental and a 20¢ tip with automatic tax enabled. The session expired unpaid. Each public webhook endpoint acknowledged a locally signed configuration check using its own destination secret. On November 21, neither destination was subscribed to session-expiration events. Verify Stripe’s delivery of the first actual payment event, viewer access, the filmmaker transfer and the subsequent bank payout against the real order.

## Coupon release verification, November 26, 2026 (UTC)

A 100% coupon completed both a rental and a purchase in Stripe’s sandbox through the embedded checkout. Each order granted access and could be recovered with the checkout email. Only the purchase granted the original download. Both orders settled at $0 with no charge or filmmaker transfer.

On production, the workspace and media runtime served the release, the coupon and subtitle tables were present in the live ledger, and the homepage film played and sought in the browser. The sandbox results cover complimentary orders. Verification of a real card payment, transfer and bank payout uses the settlement procedure above. [Stream release PR](https://github.com/aindaco1/stream/pull/42)
