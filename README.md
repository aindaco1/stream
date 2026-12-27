# Stream

**[Stream 0.3.2](https://github.com/aindaco1/stream/releases/tag/v0.3.2)** · [Changes](CHANGELOG.md) · [Previous release checks](docs/release-evidence/v0.3.1.md) · [Hosting guide](docs/origin-cloudflare.md)

Stream is an open-source player for independent filmmakers. Share a private screening or sell rentals and downloads on your own site. You set the price and keep the rights. Stream takes 0% of your sales. Viewers can leave an optional platform tip.

**To get started**, [sign up](https://streamyourfilm.com/admin/sign-up) and connect a private Cloudflare R2 bucket. Stream reads your original there and prepares video as people watch. You can send screening links without connecting Stripe. To sell, finish Stripe verification, set a price and publish. Buyers can download the original. Renters get time-limited playback.

**What’s new in 0.3.2?** You can correct individual addresses when pasting a screening guest list. Admins can also adjust the number of rows shown in analytics.

Try the [free demo](https://streamyourfilm.com/example/market-street) without a card. It simulates checkout. The [cost examples](https://streamyourfilm.com/faq#costs) show card fees, tax calculation fees and estimated storage and request costs. Stream covers the extra processing and tax calculation fees on platform tips for new marketplace orders.

R2 is the only connected storage provider today. Vimeo import is off on the hosted service. Choose **Add a film** to upload an original or select one already in your bucket.

Stream also supports coupons, separate SRT tracks and optional rental watermarks. See the [filmmaker FAQ](https://streamyourfilm.com/faq) for instructions. The [roadmap](ROADMAP.md) covers a Mini player, adjustable embed height, more storage providers and further TV testing. Plans for private screenings include [viewing devices and optional downloads](ROADMAP.md#planned-features--viewing-devices-and-screening-downloads) and [comments](ROADMAP.md#planned-feature--optional-comments-on-screening-links).

**Filmmakers** · [Setup](#guided-filmmaker-setup) · [Private screenings](#private-screenings) · [Analytics](#screening-and-program-reports) · [Programs](#film-programs) · [Embed the player](#adding-the-player-to-a-site)

**Developers and operators** · [Local preview](#try-the-preview) · [Configuration](#operator-configuration) · [Sandbox payments](#public-viewer-checkout-in-a-stripe-sandbox) · [Tests](#verify) · [Hosted service](#hosted-service)

## Adding the player to a site

Open a published film or program and choose the poster and details for your site.

- **Copy player link** if the site asks for a URL. Editors that accept Stream’s oEmbed response can turn it into a player. You can also link your film title or a still to the player.
- **Copy embed code** for an HTML block. Paste the whole snippet. Repaste older code if the player is wider than the page on your phone.

On WordPress, paste the code into **Custom HTML**. The regular Embed block can keep the player from loading. If that happens, viewers can copy the address on the poster into a new tab. Check the published page while signed out and try it on your phone. If the bank prompt looks cramped, repaste the latest code and check the block’s mobile height. See [website builders and checkout](docs/embed-compatibility.md) for test results and the [published page check](docs/embed-compatibility.md#check-a-published-page).

## Filmmaker coupons

Want to give a critic a free rental? In **Settings → Coupons**, pick the film, choose **Rentals only** and set **Percent off** to 100. You can also take a fixed amount in US dollars off the price. A code can cover one film or program or all your titles, for rentals, purchases or both.

If you set an expiration date, the code works through the end of that day in UTC. A use limit counts both completed orders and open checkouts that have reserved a use. Editing or deleting a coupon affects future orders. Anyone already checking out keeps the price they saw.

Viewers enter one code before choosing Rent or Buy. Stream calculates tips and tax on the discounted price. A fully discounted order uses a zero-total Stripe Checkout Session and unlocks after confirmation, with the usual rental window or purchase download. A partially discounted order must leave at least $0.50 before tips and tax.

## Film programs

To put a short before your feature, choose **Dashboard → Create program**. Pick at least two films and put them in screening order. You can add an introduction, a closing video and a cover image. Open the program on your dashboard to change the lineup or preview in **Details**. Check the private preview. If you want to sell the program, set a rental price, a purchase price or both in **Price**, then publish and copy the player link or embed code.

One payment covers the full program, whether checkout finishes in the player or a separate tab. **Previous title** and **Next title** move through the lineup. Captions follow the viewer’s language when a matching track is available. A purchased program includes a ZIP of the original files in order, plus individual downloads. Later lineup and price changes apply to new orders. Existing viewers keep their purchased edition while its source files remain available.

## Guided filmmaker setup

Choose **Try the player** or the animated play mark on the [Stream homepage](https://streamyourfilm.com/). The audience chart uses sample data. The silent ten-second preview and poster come from the Miles Brothers' public-domain film *A Trip Down Market Street* (1906), held by the [Library of Congress](https://www.loc.gov/item/00694408/). To try it locally, run `npm start` and open `/`.

Anyone can [sign up for free](https://streamyourfilm.com/admin/sign-up). Enter your email and accept the [filmmaker agreement](src/filmmaker-agreement.js). Opening the link we send you verifies your email, creates your account and takes you to Settings. Already have an account? Choose **Sign in** in the header. Both forms use Turnstile. Each email link works once and expires after 15 minutes. A filmmaker session lasts 14 days. The sign-up receipt records the agreement edition, email, request time and verification time. Version 3 has separate live and test editions. Keep previous editions available at their original URLs. Never change an existing receipt to a newer version.

The footer links to [Coming Soon](https://streamyourfilm.com/coming-soon), the current filmmaker agreement at `/terms`, the privacy policy at `/privacy` and the list of service providers at `/subprocessors`. The sign-up form links to the exact edition you accept.

The homepage demo simulates a rental or purchase in the browser. Neither asks for a card or creates an order. Both unlock the full public-domain film, and the purchase option also offers the MP4 download. Closing the demo resets it. Published films still use the regular checkout.

Stream uses [one email template](src/stream-email.js) for sign-up, sign-in, order recovery and private screenings. Each message has a plain-text version and a single direct link. The artwork loads without external images or fonts. Keep open and click tracking off for the sending domain so invitation and sign-in links go straight to Stream.

For an existing named workspace without an email, the operator can attach an address using its exact name. Both roles use `/admin/sign-in`. An email enrolled by the operator opens platform analytics with a separate 12-hour admin session. New filmmakers register at `/admin/sign-up`.

```sh
npm run invite -- "Existing filmmaker name" --email filmmaker@example.org
npm run invite -- --super-admin "Operator name" --email operator@example.org
```

Configure a Managed Turnstile widget for the workspace hostname. Set `STREAM_TURNSTILE_SITE_KEY` and `STREAM_TURNSTILE_SECRET_KEY` on the workspace service, along with `RESEND_API_KEY` and the verified `STREAM_RECOVERY_FROM` sender. The server checks sign-up and sign-in requests with Cloudflare before issuing a link. Set `STREAM_PUBLIC_ORIGIN` to the workspace’s HTTPS origin for links that open from other devices. On a separate viewer service, set `STREAM_WORKSPACE_ORIGIN` to that workspace so FAQ and sign-in use the same session and appearance preference. Loopback links open on the Mac running Stream. [Cloudflare server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

1. **Connect Cloudflare R2.** Choose or create a dedicated private bucket in Cloudflare, then paste its dashboard URL into Storage settings. Create an **Object Read & Write** token limited to that bucket. Enter the token value or its access key pair and confirm the scope and encrypted storage. Stream checks the connection by writing and removing a small test object. Filmmakers with an existing read-only connection can enable uploads once in Storage settings. [Cloudflare R2 permissions and credentials](https://developers.cloudflare.com/r2/api/tokens/)
   After Stream verifies the bucket, follow the optional [automatic reporting guide](docs/origin-cloudflare.md#filmmaker-storage-billing) to see usage and costs. You can also return to Settings → Storage later.
2. **Get paid with Stripe.** To create a connected account, select your business country in Stream, then continue to Stripe for identity and payout details. You can sign in to Stripe to reuse eligible business details. If Stream offers **Connect my Stripe account**, select an eligible existing Standard business directly on Stripe. Return to Stream to see what is ready or needs attention. Both payment and payout capabilities must be active. You can upload and privately preview a film while Stripe reviews your information. Publish and start selling once Stripe is ready.
3. **Add a film.** Choose **Dashboard → Add a film** and confirm you own the distribution rights. Choose an MP4, MOV or MKV up to 10 GB (10,000,000,000 bytes) from your device, or use the **Use an existing file** picker to choose a video from your bucket. Choose **Show all files** for an original with an unusual name or no extension. You can preview the selection before saving. Set a title, optional rental or purchase prices and a preview length, then choose **Check film and create preview**. Stream sends new uploads to a unique key in your bucket in 8 MiB parts, validates the original and saves the film privately. Open **Watch private preview** on its film card.

New uploads start out private. If you only want private screenings, leave both prices blank. Clearing a price turns off that offer for new orders. For a published program, choose **Publish changes** to apply edits.

### Share a public title

Choose **Share** beside **Copy player link** on a published film or program.
Viewers can also share directly from the player. The [preview card](docs/embed-compatibility.md#social-sharing)
uses your public thumbnail or a title card. To send a private cut, use Screening Links.

### Private screenings

Open a film or program on the **Dashboard**. In **Screening Links**, you can share it without checkout, even if you've set a price in **Price**. You can add a password, limit access to invited email addresses or do both. Set an expiration date and a screening limit for the whole group or for each guest.

Use a password just for that screening. Under **Shared links**, choose **Show password** to see or copy it for 30 seconds. This works on new active or paused links, including email invitations. Older links only have a one-way password hash. If you forget one of those passwords, create a replacement link and revoke the old one.

Choose **Send invitations** to email each guest a personal link and any password you set. Guests can open the link on another device if it’s active and they have screenings left. Links expire after 30 days by default. Choose 1 to 365 days. Anyone with the email can use that guest’s screenings and add to their viewing history. Leave the guest list blank to copy and send a shared link yourself. Older shared URLs with a guest list still use the previous 15-minute email check.

Guests can pause or close the tab and return to the player from their browser history or a bookmark until the link expires. The same browser remembers their place, including which film they were watching in a program. They don’t need to reopen the email or use another screening. Starting again after the film or program ends, switching browsers or clearing site data requires another available screening. [Screening access](docs/screening-link-analytics.md) uses a cookie and a key saved in that browser. Older sessions require one fresh unlock to enroll the key.

Opening the link doesn’t use a screening. Stream counts one when it grants access after the guest presses Play. Starting a program counts once for the whole lineup, including the opening and closing videos. The link keeps the order you saved, even if you change the draft later. Pausing or revoking a link stops new media requests.

Turn on **Screening watermark** when you create a link to put a short code in the picture for four seconds each minute. Check **Shared links** for the code beside each invited email or, if you didn't enter any addresses, under **Access**. The same code follows the viewer through a whole program. Codes appear in the dashboard before anyone watches. They identify an invitation or link and don't prove who made a copy. To watermark a screening you've already shared, make a new link and pause or revoke the old one.

### Screening and program reports

For [individual screening progress](docs/screening-link-analytics.md), add up to 100 addresses in **Invited emails**. Use a comma, space or Enter after each address, or paste a list. Guests see a notice before they play. Under **Shared links** you’ll see each guest’s best progress per film, last viewing date and screening count for up to 30 days. Guests can end the screening and delete their progress across devices. Links without a guest list show group reports only.

**Playback unconfirmed** means Stream granted access but hasn’t received a playback update. A browser can block reports or lose its connection. An admission uses a screening even if no playback start reaches the report.

In **Analytics**, you can see how often each cut started, minutes watched, completion and the share of measured starts that reached each interval. For invited screenings, we include a title in group reports after the UTC day ends if guests watched under at least ten distinct invited addresses that day.

Leave **Invited emails** blank to see totals for each link under **Screening Links**, with or without a password. You’ll see visits, screenings granted, starts, average watch time and the share of starts that played at least 90% of each film. In **Analytics**, these totals count right away. The retention chart needs at least ten starts for the title in the selected period. Per-link totals begin when the new reporting code is installed.

Which films did people watch most? Program **Analytics** ranks films by measured starts. Compare average watch time, total minutes and the share of plays that reached 90% of each film. You can look at rentals and purchases together or separately. Pick a title for retention and playback quality.

The period you choose applies to both viewing and downloads. We count each full file sent to a buyer, including repeats. We count ZIPs separately and skip partial transfers and requests for headers. When you look at private screenings, the download ranking still refers to purchases of the latest published edition. Choose **Purchases** to compare past editions. We keep daily counts without buyer identifiers. We can't reconstruct earlier downloads.

### Vimeo import and storage settings

Vimeo import shows **Coming soon** by default, including locally. Use **Add a film** to upload your original. To test imports, set `STREAM_VIMEO_ENABLED=1` and [configure the Vimeo credentials](docs/origin-cloudflare.md#vimeo-import). Then choose **Import from Vimeo**, connect your account and open **Library**. Stream loads your videos in the background. Pick the ones you want, or use **Select All** for every eligible video. **Review selection** shows the count, how much storage you'll need and where the files will go.

You can close the tab and come back to **Library** to check progress. Retries continue while you're away. Reload the page to pick up changes on Vimeo. **Connection** shows your Vimeo account name and email when available. You can disconnect there.

If Vimeo only provides a streaming copy, you can approve it for rentals and private screenings. To sell downloads, you'll need the original. You can also add a separate SRT or poster in Stream. [Importer setup and release checks](docs/origin-cloudflare.md#vimeo-import)

**Settings** opens on Storage. Choose **Replace R2 key** to update access to the selected bucket, or **Use a different bucket** for future uploads. Storage and Payments link to their sections in the public FAQ at `/faq#storage` and `/faq#payments`, with setup guidance, fees and worked examples. The [R2 request estimator](https://streamyourfilm.com/faq#request-pricing) compares monthly views at four average watch times. It assumes 20 reads per minute, one 1 GB multipart upload and no other account activity. The projection in Settings uses reported account usage instead.

Stream follows your device theme. Use the **Dark mode** button in the footer to switch across sign-in, the FAQ, settings and the dashboard. Switch back to the current device theme to resume automatic changes.

### Filmmaker dashboard

Open **Dashboard**. **Overview** shows sales, order mix, watch time and recent gross revenue. Below it, open a film or program to edit its saved details. The tab row holds its place when you switch sections. On a phone, choose Dashboard from the **Filmmaker workspace** menu. Open a film by its title. In **Price**, set rental and purchase prices, choose 1–720 rental hours and a preview of 0–180 whole seconds, then return to **Details** to publish and copy the embed code. A zero-second preview shows the offers immediately. Leave at least one full second at the end of the selected video. The filmmaker can change future offers without altering the price or expiry of an existing order.

Save an optional synopsis, credits and a filmmaker message under **Film details**. For a published film, select which fields to include under **Embed this film**. The player link and HTML include the poster style and field selection you preview. Copy them again to change those choices on an existing site. The player skips empty fields. A published program keeps its current edition until you choose **Publish changes**.

### Reading Overview

**Overview** combines films and programs. Open a title’s **Analytics** tab for its own figures. Financial totals are in U.S. dollars.

| Figure | What counts |
| --- | --- |
| Preview starts and paid plays | A start reported by the player. Repeat plays count. Pausing, seeking, requesting video data and retrying an event don’t add plays. |
| Rentals and purchases | Each completed order, including a free coupon order. A program is one order even if the viewer watches every film. |
| Revenue | The price after discounts. A complimentary order adds $0. Stream holds tax for remittance and accounts for tips separately. |
| Net revenue | Revenue less the filmmaker’s share of card processing and confirmed Tax Basic fees, with payment adjustments applied. Stream covers the extra fees on tips for new marketplace orders. |

Pending card fees use the standard U.S. domestic rate on the film price plus its sales tax, rounded per payment. A signed `charge.updated` event or a background fee check replaces the estimate, even for an expired rental. An open Dashboard refreshes while estimates remain. Check Stripe for bank payouts and dispute adjustments.

### Taking a title offline

Unpublishing removes the public preview, stops new orders and requests expiration of open checkouts. If Stripe is unreachable, the Dashboard shows outstanding closures and Stream retries. Archiving also moves the title out of the active library. Restoring it leaves it private.

Taking a film offline also unpublishes programs that include it. Keep the original files and credentials available for existing renters, buyers and private screenings. To end a private link, revoke it under **Screening Links**.

### Thumbnails

Under **Dashboard → Films → Details → Thumbnail**, choose a JPEG, PNG or WebP up to 8 MB. A 1920 × 1080 image fits the player. Preview its framing and save. You can adjust, replace or delete the image on the same card. Stream saves a JPEG with the crop settings at `stream-thumbnails/<film-id>.jpg` in the film’s bucket. Published embeds pick it up on reload. The server signs short-lived credentials for each write and read-only credentials for playback. [Cloudflare’s scoped R2 credentials](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)

### Platform analytics

On the host, run `npm run invite -- --super-admin "Stream owner"` with the same `STREAM_STATE_DIR` and setup origin as the service. Open the private one-use link and select **Continue to Stream**. Reissue a link with the same name to return after the 12-hour session ends. The account is separate from filmmaker accounts, including a filmmaker with the same name.

Keep the invitation private. At `/setup/admin`, the all-time overview and 30-day charts separate sales from Stream income. Select **Filmmaker net** to rank accounts by earnings, or **Stream income** to see whose sales brought in the most tips. Choose a filmmaker for the same report by film and program. **More columns** includes the fee breakdown and transfers to review.

Stream income counts tips after tax and the extra fees Stream pays, grouped by the original payment date in UTC. We leave out tips with unconfirmed fees, refunds (including partial refunds), revoked access or unresolved or lost disputes. The tip rate measures how often viewers tipped at checkout, before adjustments. Free orders don’t count toward that rate. Filmmaker net includes recorded payment adjustments and may change as fees come in.

### Operator configuration

In local development the setup and viewer services run on loopback and share a private SQLite database. The hosted service uses the [Cloudflare deployment](docs/origin-cloudflare.md). To expose a local rehearsal over HTTPS, terminate TLS ahead of the server, forward the original Host, and set `STREAM_PUBLIC_ORIGIN` to the exact HTTPS origin in both the service and invite CLI. Keep query strings, invitation links, form bodies and credentials out of proxy logs. Do not forward payment callbacks to the demo rental CLI.

| Setting | Purpose |
| --- | --- |
| `STREAM_STATE_DIR` | Private state directory, outside the checkout and cloud sync. The `filmmakers/` subdirectory holds SQLite and its owner-only credential encryption key. Back up both privately. Run one filmmaker setup service and one viewer service per state directory on the same host. |
| `STREAM_VIEWER_ORIGIN` | The public HTTPS viewer origin used in dashboard embed code when setup and playback use different hosts. Local setup defaults to the viewer at port 8793. |
| `STREAM_LOCAL_PREVIEW_PORT` | Optional separate port on 127.0.0.1. Set the same value for the local setup and viewer services to let the dashboard preview films directly. Copied embeds continue to use the public viewer origin. |
| `RESEND_API_KEY`, `STREAM_RECOVERY_FROM` | Enable viewer access emails and workspace sign-in emails with a Resend key and verified sender address. Stream supplies the display name. Keep secrets in the viewer environment. On startup the service checks older active orders for their verified checkout address without emailing those viewers. |
| `STREAM_RECOVERY_TEST_TO` | Limit recovery mail to one exact recipient in a shared sandbox, such as `delivered@resend.dev`. |
| `STRIPE_CONNECT_SECRET_KEY` | Stream’s server-side Connect platform key. Use a sandbox key for rehearsal. Filmmakers enter identity and bank information on Stripe. |
| `CLOUDFLARE_OAUTH_CLIENT_ID`, `CLOUDFLARE_OAUTH_CLIENT_SECRET` | Optional [Cloudflare approval for storage usage](docs/origin-cloudflare.md#filmmaker-storage-billing). Register the exact `/setup/r2/billing/callback` URL. Payment and invoice details require separate Billing Read access. |
| `STRIPE_CONNECT_CLIENT_ID` | Optional, mode-matching Standard OAuth client ID. Enable eligible existing-account connections in the Connect platform and register the exact `/setup/stripe/oauth` redirect on your origin. |
| `STRIPE_CONNECT_LIVE` | Test mode is the default. Live onboarding requires an explicit value of `1`, a matching live platform key and an HTTPS origin. Test and live connections are stored independently. |

Configure the platform for Accounts v2 merchant onboarding with a full Stripe Dashboard, direct charges and Stripe-managed fees and losses. Marketplace checkout also requests the recipient capability to receive transfers. Set Connect branding, enable networked onboarding to reuse eligible details, and configure collection of external payout details. The card stays available for explanation when the operator has not configured Connect. Storage and private previews work independently. [Stripe-hosted onboarding](https://docs.stripe.com/connect/hosted-onboarding?accounts-namespace=v2) · [Networked onboarding](https://docs.stripe.com/connect/networked-onboarding) · [Existing Standard accounts](https://docs.stripe.com/connect/oauth-standard-accounts)

Stream offers Stripe onboarding in a specific set of business countries. Viewer locations and filmmaker eligibility are separate. Settings and the FAQ show the [same country list used by onboarding](src/payout-countries.js). Stripe must confirm the account’s business country and enable its capabilities before publication and each new checkout. A filmmaker’s payout is their own sales proceeds after fees. They keep their film rights. Viewer checkout runs in USD. The hosted service processes live payments and local rehearsals use Stripe’s sandbox. [Stripe cross-border payouts](https://docs.stripe.com/connect/connect-cross-border-payouts)

To start Stripe setup over, open **Settings → Payments**. Select **Reset Stripe connection**, review the named seller and mode, and confirm. New sales on published films resume when a connected account is ready. Unfinished checkouts on the old account are closed. Settled orders keep their original seller, payment history and viewer access. Reset changes Stream’s active connection. The filmmaker can manage provider authorizations separately in Stripe.

Setup cards, screening invitation fields and analytics row controls come from Admin Shell **0.34.0** in the pinned `dust-wave-platform` submodule. Stream owns the filmmaker sessions, rights records, provider calls and media checks. To run the form rehearsal, install Chromium with `npx playwright install chromium` and run `npm run check:setup`. This browser rehearsal uses simulated provider responses, real forms and the private preview renderer. The sandbox sale commands below contact Stripe and create test payments. [Cloudflare R2 credentials](https://developers.cloudflare.com/r2/api/tokens/) · [Cloudflare uploads](https://developers.cloudflare.com/r2/objects/upload-objects/)

## Public viewer checkout in a Stripe sandbox

Finish setup, save a film and select **Check Stripe status**. When charges and payouts are enabled, publish the verified film from the filmmaker dashboard. Existing `STREAM_PUBLIC_FILMS` entries continue to work. Explicit unpublishing in the dashboard takes precedence. Use the same legacy list in the setup and viewer environments while those entries are in use.

```dotenv
STREAM_PUBLIC_FILMS='[{"owner":"Example filmmaker","id":"f-00000000-0000-4000-8000-000000000001"}]'
```

Run `npm run viewers` with the same `STREAM_STATE_DIR` as setup, the Store sandbox’s matching `STRIPE_CONNECT_SECRET_KEY` and `STRIPE_CONNECT_PUBLISHABLE_KEY`, and a 32-byte base64url `STREAM_RENTAL_SECRET` (or the state directory’s existing `rental.env`).

For the marketplace rehearsal, set `STREAM_STRIPE_TAX_MODE=marketplace` on setup and viewer. Configure the platform's Stripe Tax business address and a sandbox registration for the location under test. In Settings, finish Stripe setup for each filmmaker so their recipient account can accept transfers. Register a platform webhook for `/checkout/platform-webhook` and set its signing secret as `STRIPE_PLATFORM_WEBHOOK_SECRET`. Keep the connected-account webhook at `/checkout/webhook` with its own `STRIPE_CONNECT_WEBHOOK_SECRET` for existing direct charges. For a local rehearsal, a single Stripe CLI listener can forward both kinds of events. Put its displayed signing secret in both variables.

```sh
stream_events=$(node --input-type=module -e 'import {viewerWebhookEvents} from "./src/viewer-checkout.js"; console.log(viewerWebhookEvents.join(","))')
stripe listen --events "$stream_events" \
  --forward-to http://127.0.0.1:8793/checkout/platform-webhook \
  --forward-connect-to http://127.0.0.1:8793/checkout/webhook
```

Open `http://127.0.0.1:8793/screening`. For a shared HTTPS preview, set `STREAM_PUBLIC_ORIGIN` to the exact viewer origin and forward events through that origin. The viewer service exposes published films and viewer routes. [Stripe Connect webhooks](https://docs.stripe.com/connect/webhooks)

Marketplace checkout takes one payment for the film, optional tip and applicable tax. Film prices are tax-exclusive. The platform tip is calculated on the pre-tax film price and includes any tax applicable to the tip. The sandbox uses Stripe's timed video streaming code for rentals, its bundled streaming and permanent download code for purchases, and its general services code for voluntary platform support. Stream treats optional platform support as taxable at the film’s reporting location in the New Mexico rehearsal. A jurisdiction without a sandbox registration can return zero tax. [Stripe Tax codes](https://docs.stripe.com/tax/tax-codes)

For eligible New Mexico viewing addresses, Stream uses the pinned shared tax calculator and Stripe manual rates for the whole order. Automatic Stripe Tax handles other locations and unresolved addresses. Set `STREAM_NM_MANUAL_TAX=0` to revert new marketplace orders to automatic tax. [New Mexico gross receipts tax for Stream](docs/new-mexico-grt.md)

The platform charges the viewer and transfers the film price less its share of card processing and the actual Tax Basic fee to the saved filmmaker account. The transfer is linked to the original charge. A delayed fee or failed transfer is retried without charging the viewer again. Review transfers affected by an external payment adjustment in the operator dashboard and reconcile them in Stripe.

When automatic tax is used, Stripe Tax Basic’s Checkout fee is separate from card processing and applies to the full payment where registered. Stream keeps a ledger of the film price, tip, tax included in the tip, total tax and final charge. [Stripe marketplace payments](https://docs.stripe.com/tax/tax-for-marketplaces) · [Stripe Tax pricing](https://stripe.com/tax/pricing)

### Reconcile Tax Basic fees

These commands operate on a file-backed rehearsal. The [hosted Worker](docs/stripe-pilot-operations.md#fee-confirmation) checks reports automatically. Review unresolved charges in the operator dashboard.

For new automatic-tax marketplace orders the viewer gets access when payment is verified. The transfer worker waits for the card fee and the actual Tax Basic fee. For standard pricing we calculate both fees on the film and its sales tax alone. Stream pays the difference between those fees and the full charge’s fees, including rounding. See [fee allocation](docs/stripe-pilot-operations.md#platform-tip-fees) for custom rates and historical orders. Eligible New Mexico orders using manual rates bypass Tax Basic. For every automatic-tax order, even when the viewer owes no tax, reconcile the Stripe fee. Orders already opened before this change keep their original payout terms.

Use the viewer process’s `STREAM_STATE_DIR` and the Stripe platform account ID. In Stripe, export the **itemized Fees report** by incurred date, including product, feature name, amount, currency, incurred-by ID and balance transaction ID. Use the account’s report or an organization report with account IDs. Use synthetic report rows for local rehearsals. The hosted service retrieves live fee reports from Stripe and exposes unresolved fees in the operator dashboard.

```sh
npm run tax:fees -- pending acct_PLATFORM
npm run tax:fees -- import acct_PLATFORM /private/path/itemized-fees.csv
```

Import the report regularly. Stripe says fee data can take up to 96 hours after a fee affects the balance. Stream matches the Automatic Tax feature to a paid charge, PaymentIntent or Checkout Session. It splits the billed fee amount before any tax Stripe charges on its service. A pending order stays pending if the report has no matching line.

For a charge manually matched to a verified fee, use `npm run tax:fees -- confirm acct_PLATFORM ch_CHARGE FEE_CENTS txn_BALANCE`. Use its actual fee balance transaction so Stream can distinguish a separate debit from an amount already included in card processing. To confirm zero after reviewing a complete report and any separate billing, use `confirm acct_PLATFORM ch_CHARGE 0 frr_REPORT`. Imported fees are immutable, and repeating an import is safe. Review unexpected identifiers, credits or multiple fee lines before settling the affected charge. [Stripe Fees report](https://docs.stripe.com/reports/all-fees) · [When Stripe charges the fee](https://docs.stripe.com/tax/how-tax-works#pricing) · [U.S. launch registrations and remittance](docs/us-registration.md)

When migrating a rehearsal from the old tip split, stop the previous checkout and transfer workers before admitting new orders. To roll back, close new checkout and settle or cancel outstanding orders opened under the split rule before restarting older workers. Existing installations with only a connected-account webhook continue their direct-charge sandbox. Configuring the platform webhook enables marketplace mode by default. Setting `STREAM_STRIPE_TAX_MODE=off` returns new sandbox orders to the legacy direct-charge flow. Retain both webhook secrets to reconcile existing payments.

Embed a published film on another site with its viewer URL. Let the iframe shrink with its container and allow vertical scrolling for small screens, larger text, and bank verification. Use HTTPS for the publisher and the player.

```html
<iframe src="https://stream.example.org/embed/f-00000000-0000-4000-8000-000000000001"
  title="Film title" width="100%" height="610" frameborder="0"
  style="width:100%;max-width:640px;height:auto;aspect-ratio:640/610;min-height:500px;max-height:610px;border:0;box-sizing:border-box;display:block"
  loading="lazy" allow="autoplay; payment; fullscreen; picture-in-picture" allowfullscreen></iframe>
```

After the preview, viewers choose a timed rental or a one-time purchase when the filmmaker offers it. The film title, offer and total appear together in the player. Stripe hosts the email and card fields and supports browser autofill. Viewers can also type their details. The Pay button stays in view as the fields scroll in short embeds, displays the total from Stripe and accepts a single submission while confirmation is in progress. An issuer may ask for card verification. Normal card payments complete in the player. [Stripe Payment Element](https://docs.stripe.com/payments/payment-element) · [Stripe confirmation](https://docs.stripe.com/js/custom_checkout/confirm)

Stream verifies the charge on the account that collected it and checks the final Stripe tax amounts before unlocking the film. Each embed keeps its own order. Rentals run from payment and show the expiry in the viewer’s local time. Buyers can watch and download the original file. All sales are final.

Stream verifies payment status with Stripe and stops serving media when a payment is fully reversed or a dispute is lost. A new or renewed playback grant also rechecks Stripe if the last verified payment read is over five minutes old. An open dispute pauses access, a win restores eligible access, and Stripe adjustments appear in net revenue. Previously buffered media and completed downloads remain on the viewer’s device. [Stripe direct charges](https://docs.stripe.com/connect/direct-charges) · [Stripe test cards](https://docs.stripe.com/testing)

If the fields won’t load or a bank prompt needs more space, choose **Open checkout in a new tab**. The order, coupon and tip carry over. Enter payment details in the new tab. If you already tried to pay, use **Check payment** in the original player before trying again.

If a download stalls, choose **Open your purchase in a new tab** beside the download, or copy the link under **Save purchase link** into a new tab. Choose **Watch on another device** after renting, or **Save purchase link** after buying. The private link restores that order and its saved position. Anyone with a copy can use its access. Keep it out of public embed code. With recovery email configured, a viewer can also select **Restore access** and enter the email used at checkout. The emailed link expires after 15 minutes and is consumed when the viewer selects **Restore and watch**. Stream stores a keyed address fingerprint. A new device uses the same order and expiry.

New sandbox orders use Stripe Checkout Sessions with the Payment Element and offer card payment. Earlier orders can finish on their original checkout. Saved-card suggestions depend on the browser, its settings, and the publisher’s iframe permissions. Check the [permissions on the specific embed](docs/embed-compatibility.md#why-the-bank-step-matters) for scripts, same-origin access, forms, downloads and opening a separate tab. Test checkout and bank verification on the published page. [Stripe integration security](https://docs.stripe.com/security/guide) · [Stripe card authentication](https://docs.stripe.com/payments/3d-secure)

For a repeatable browser regression, generate the clock fixture with `npm run fixture` once, then run `npm run check:viewer-checkout`. It exercises separate publisher and player origins, real media playback, and a simulated payment provider.

## Try the preview

Use Node 22.23.4+, 24.22.1+, or 26.12.1+ on those major lines, and FFmpeg with libx264 and AAC. The fixture generator makes a 136-second clock with a tone that changes pitch at ten seconds.

```sh
git clone --recurse-submodules https://github.com/aindaco1/stream.git
cd stream
npm ci
npm run fixture
npm run rental:test -- --init
STREAM_SOURCE=file npm start
```

Open [the player](http://127.0.0.1:8787/embed/clock) and choose **Play 10-second preview**. For an existing checkout, run `git submodule update --init` before `npm ci`.

## Read a private R2 film

1. Sign in to your existing Cloudflare account, or create one, enable R2, and create a dedicated private bucket. Keep the public development URL disabled and leave custom domains disconnected. A read-only R2 token can read every object in the selected bucket.
2. Use the synthetic `.local/clock.mp4` for the first test. For any other film, confirm you own or have permission to distribute it before uploading. Upload the file in the R2 dashboard under **Objects** and keep its exact object key. The playback service uses the existing object.
3. From R2’s API token settings, create a token with **Object Read only**, select **Apply to specific buckets only**, and choose this bucket. Give test credentials an expiry. Save the access key ID and secret access key when Cloudflare displays them. [Cloudflare R2 token guide](https://developers.cloudflare.com/r2/api/tokens/)
4. Run `npm run rental:test -- --init` to create the private operator directory. On macOS it is `~/Library/Application Support/Dust Wave Stream Prototype`. On Linux it is `~/.local/state/dust-wave-stream-prototype`. Set `STREAM_STATE_DIR` to override it across commands. In this directory create the two plain-text files below with owner-only permissions (0600). Keep the directory outside a repository or synced folder.

`source.env`

```dotenv
R2_ACCOUNT_ID=your-cloudflare-account-id
R2_BUCKET=your-private-bucket
R2_OBJECT_KEY=your-film.mp4
```

`r2.env`

```dotenv
R2_ACCESS_KEY_ID=your-bucket-scoped-access-key-id
R2_SECRET_ACCESS_KEY=your-bucket-scoped-secret
```

5. Run `npm run inspect`. It reads the film and prints its duration, segment count and opaque revision. Run `npm start` and open the player. The playback process signs HEAD and conditional byte-range GET requests server-side. Replacing the object invalidates subsequent media reads. Restart and inspect the new revision before issuing a new rental.

Stream accepts seekable MP4, MOV and MKV originals with H.264, H.265/HEVC, AV1 or VP9 video, up to 10 GB and four hours. Install FFmpeg and ffprobe with the video decoders, subtitle decoders, AAC and libx264 available on the host. Compatible H.264/AAC originals can be repackaged directly. Other supported inputs use on-demand H.264/AAC playback renditions, up to 720p at 24 fps. Purchases preserve the original container and resolution.

Start a film or program rental and choose **AirPlay** in Safari or **Play on TV** in other supported browsers. Stream uses the browser’s device picker when it can play the protected HLS stream. If no compatible TV is available, **Watch on another device** provides a private link you can open in Safari for AirPlay. Both devices must be able to reach the public HTTPS player.

The receiver gets a private URL that authorizes encrypted HLS for that rental and film revision. For programs, each title in the rented edition has its own receiver URL and encryption key. Use the player’s Previous and Next controls to change titles. The player remembers the viewer’s caption language across titles. Its requests use the existing order checks, and the URL expires after ten minutes of inactivity or at the end of the rental. Treat receiver URLs and media request paths as secrets when configuring proxy logs. A player restart clears receiver sessions. Press Play in the embed to reconnect with an active rental.

A filmmaker can turn on **Rental screener watermark** in a film’s or program’s **Price** tab. Rental frames carry an eight-character order reference for four seconds each minute, moving between interior positions within the overlap of common center crops. Super-admins can enter the code on Platform analytics to find the associated payment and checkout email. This opt-in uses the on-demand H.264/AAC renderer. Free previews, purchased playback and downloads keep their usual picture. Published program editions retain their watermark setting.

On the filmmaker Dashboard, open a saved film and find **SRT subtitles** in **Details**. Edit the rows in place, use **Add track** or **Remove**, then choose **Save subtitles**. Each new track needs a UTF-8 SRT file up to 512 KiB. You can change its language, label or type while keeping its current file. Choose a suggested language or type a language tag such as `es-MX` or `cy-GB`. The track label is the name viewers see. Two English tracks can provide ordinary subtitles and SDH. Tracks belong to that cut of the film and follow it into programs. Program Details shows the tracks under each lineup title. Uploads are converted to WebVTT once. Preview cues stop at the preview cutoff. Purchased originals retain their original embedded tracks.

Viewers can use the CC control on the video to choose a subtitle track or turn subtitles off. Compatible browsers also show a picture-in-picture control during playback. Text tracks are delivered as WebVTT. Selecting a picture track renders its images onto that playback rendition. Preview video and captions end at the filmmaker’s cutoff. Stream reads the private original through conditional byte ranges and keeps temporary playback data on the host. The host reserves two concurrent jobs for inspection and playback rendering, and one for longer previews or a full subtitle scan. The first selection of a language in a large file may need a scan of the original. Later requests can reuse its in-memory result. Short previews use their own read and time limits.

## Reuse the feature-length film

Run `npm run fixture -- --feature` to create `.local/feature-clock.mp4`. The video is a 90-minute synthetic projection chart with an elapsed-time display. It uses 12 fps baseline H.264, mono AAC and four-second keyframes. The 440 Hz preview tone changes to 660 Hz at ten seconds, then rises 60 Hz every fifteen minutes. The cues at 05:00, 45:00 and 89:00 are 660, 840 and 960 Hz. The fixture stays available in its bucket between test runs. The generator can recreate it for a new account.

To run the two-filmmaker rehearsal, keep the short film in the first bucket. Create a second private bucket in the same account, upload the feature there and issue a separate **Object Read only** key scoped to that bucket. Under the operator directory, create a `feature/` directory with its own `source.env` and `r2.env` using the file formats above. Keep both directories private.

```sh
# Use the base operator directory for inspection and for running the server.
npm run inspect -- feature
# Substitute your feature operator directory and the revision printed above.
STREAM_STATE_DIR="/path/to/operator/feature" npm run rental:test -- maker-b/feature REVISION_FROM_INSPECT
npm start
```

The feature operator gets a separate signing key, test order and receipt. Keep the order journal for retries. After a receipt expires, archive that filmmaker’s completed `test-order.json` privately before starting a fresh sandbox purchase. The signing key and R2 object can be reused. The short and feature routes are `/embed/clock` and `/embed/feature`. Each has its own offer and permission scope. The public embedding page contains only the public iframe URLs. Supply the rental receipt to the buyer's individual player.

## Verify a filmmaker’s sandbox sale

This CLI tests a legacy direct charge to one connected account. Use the [marketplace sandbox](#public-viewer-checkout-in-a-stripe-sandbox) for the checkout flow that runs on the hosted service.

Save a film through filmmaker setup and connect that filmmaker’s Stripe sandbox account. Supply the platform sandbox key as `STRIPE_CONNECT_SECRET_KEY` using your local secret manager. Use the same operator directory as setup. Copy the saved film ID from its private preview URL.

```sh
npm run rental:test -- --connected "Filmmaker name" f-SAVED-FILM-UUID
```

The command checks the original’s recorded revision, rights and seller ownership, then refreshes Stripe’s card and payout status. It charges USD 0.99 directly to the connected sandbox account using Stripe’s test Visa. It retrieves the saved PaymentIntent in that account, reconciles the charge and its processing fees against the connected balance transaction, and verifies a 48-hour receipt for the saved film.

The accounting evidence includes total fees and a breakdown of Stripe fees, pass-through fees, and taxes when present. This rehearsal requires a USD settlement balance and itemized fee details. The balance status shows whether funds are pending or available in the connected Stripe sandbox balance. During the 48-hour rental, rerun the same command to refresh that evidence. [Stripe direct charges](https://docs.stripe.com/connect/direct-charges) · [Balance transaction details](https://docs.stripe.com/expand/use-cases)

One sandbox order is reserved for each saved film. Retries and concurrent runs share that order. The operator directory contains the private receipt and redacted accounting evidence in `connected-test-rentals/FILM_ID/receipt.txt` and `evidence.json`. The receipt is validated inside the operator command. The filmmaker’s setup preview remains the available web route for this film.

## Exercise a paid rental

Use the operator CLI with a Stripe sandbox secret supplied through your local secret manager as `STRIPE_TEST_SECRET_KEY`. The player needs only its signing and read-only storage credentials. This demo charges USD 0.99 in the sandbox account that owns the supplied key. To test a filmmaker’s connected balance, use the saved-film command above. For the same operator directory, a retry retrieves or resumes the same order. [Stripe testing guide](https://docs.stripe.com/testing)

```sh
npm run inspect
npm run rental:test -- clock REVISION_FROM_INSPECT
```

For a file-backed rehearsal, set `STREAM_SOURCE=file` for the inspection and player. The CLI verifies the captured payment, amount, currency, film and revision before saving `receipt.txt` in the private operator directory. Rental time starts at Stripe’s successful charge timestamp. The private player URL is `/embed/clock#receipt=SIGNED_RECEIPT`. Keep it with the buyer. It is a bearer credential. The player removes it from the address bar on load. A public embed only needs the public player URL.

Each iframe keeps its own session in memory. The server checks a short-lived, film-specific grant for every rental playlist, key and segment. The player sends the grant in a request header. The browser receives AES-128 HLS and the data needed to play it. A viewer with valid access can capture playback. New receipt issuance checks the current payment status. Published sandbox films additionally check the local payment ledger on playback and download requests after signed Connect events.

## Verify

[GitHub Actions](.github/workflows/test.yml) runs the full suite on pull requests, every push to `main`, and tags. To check a branch before opening a pull request, choose **Test → Run workflow** and select the branch. A newer pull request revision replaces any unfinished run for the same pull request.

Use a supported Node version from `package.json` and install FFmpeg with ffprobe. The browser checks use disposable data. Run the fixture step in a clean checkout or use your existing local test clip.

```sh
git submodule update --init --recursive
npm ci --ignore-scripts
npm audit --audit-level=high
npx playwright install chromium firefox webkit
STREAM_SCREENING_BROWSER=1 npm test
npm run check:edge
npm run check:quality
STREAM_BROWSER_ENGINE=firefox npm run check:quality
STREAM_BROWSER_ENGINE=webkit npm run check:quality
npm run check:setup
npm run fixture
npm run check:viewer-checkout
```

The checkout tests also cover an off-site bank return with and without browser storage. To check a published test page, follow the [signed-out layout check](docs/embed-compatibility.md#check-a-published-page). Use a Stripe sandbox for payment tests.

CI uses the runner’s Chrome for the full rehearsal. Chrome, Firefox and WebKit check 27 views at 320, 768 and 1280 CSS pixels, including 200% text, keyboard use, reduced motion, axe rules and public link previews. The edge check verifies the production sitemap, response headers, built assets and session boundaries with disposable data. [Release checks and manual coverage](docs/release-evidence/v0.3.0.md) explain what still needs a device or provider account.

### Optional downloader check

The browser check requires a built copy of the downloader extension. Set `STREAM_DOWNLOADER_PATH` to its unpacked extension directory. The default is the sibling checkout’s `../downloader/extension`. Start the player, then run the check in a second terminal. It uses a disposable Chromium profile with third-party cookies blocked and writes a redacted report under `test-results/`. Override the destination with `EVIDENCE_DIR`.

```sh
npm run check:browser -- --preview-only
STREAM_RECEIPT_FILE="/path/to/operator/receipt.txt" npm run check:browser
```

The full check uses the ordinary extension popup on the player and on a separate embedding origin. It measures saved media with FFprobe, decodes it with FFmpeg, and checks the paid stream at two minutes. The combined page has two copies of the first player and a second film ID. Both IDs deliberately share the single synthetic source in this test. To scan browser-visible responses for your actual storage identifiers, run the check with the nonsecret source settings loaded, for example with `node --env-file="/path/to/operator/source.env" scripts/check-browser.js`.

An extension may still list a public preview after a rental starts. The check accepts a saved file during rental only if it decodes and matches the SHA-256 digest of both validated public preview downloads. Without a matching reference, any saved file fails the check. This covers the tested extension and fixture. Other tools may still save a viewing copy.

### Safari playback rehearsal

The 90-minute fixture passed on macOS Safari 27.2, iPhone Simulator and a physical iPhone 16 Pro Max with iOS 27.2.1. Its clock matched the original after seeks to 45:00, 89:00 and back to 5:00. In both rental directions the neighboring film stopped at ten seconds while the rental kept playing.

Configure both R2 films and their sandbox receipts, and keep the two local fixture originals for frame comparisons. Start the player with `PORT=8895 npm start`. In a second terminal on macOS, run `node scripts/check-safari.js desktop` with Safari’s WebDriver available. The harness opens an external embedding page, rents one film while leaving its neighbor preview-only, and repeats with the roles reversed. It compares the clock in presented video frames against the original MP4s. Set `EVIDENCE_DIR` to save the JSON report to a private directory of your choice.

For an iPhone on the same private Wi-Fi, leave the loopback player running. On the Mac run the following, substituting the Wi-Fi interface if it differs from `en0`.

```sh
STREAM_PUBLISHER_BIND="$(ipconfig getifaddr en0)" \
STREAM_PUBLISHER_HOST="$(scutil --get LocalHostName).local" \
node scripts/check-safari-manual.js
```

Scan the QR image at the path the command prints. In ordinary iPhone Safari, tap **Play rental**, then **Play 10-second preview**. The test switches the films after the preview ends. Repeat the two taps and wait for the completion message. The invitation is single-use, lasts ten minutes, and exercises only the synthetic fixtures. The relay keeps the receipts on the player side and closes after the test. The Mac saves the frame comparisons and the preview endpoint in the evidence directory. This local HTTP fixture test can run with the iPhone’s Developer Mode off.

## Hosted service

The production filmmaker workspace uses **streamyourfilm.com**. Published film and program embeds use **watch.streamyourfilm.com**. Both hostnames belong to the same Cloudflare Worker. A SQLite-backed Durable Object stores live accounts, payment records and filmmaker agreement receipts. The media service runs in a separate Cloudflare Container and reads originals from each filmmaker’s R2 bucket. Filmmakers sign up on the main domain and connect a private bucket and a live Stripe account before publishing a paid film. [Public workspace](https://streamyourfilm.com/) · [Deployment and recovery](docs/origin-cloudflare.md)

The local rehearsal uses its own Stripe sandbox, database, agreements and playback keys. Use that environment for test cards, declined payments and rental expiry. Live checkout is enabled. The 0.3.1 bank challenges ran in Stripe’s sandbox. For a real sale, verify both signed event destinations, tax settings and the filmmaker’s payout eligibility. Follow the payment from the buyer’s receipt to the transfer and bank payout. [Live payment operations](docs/stripe-pilot-operations.md) · [New Mexico reporting](docs/new-mexico-grt.md) · [U.S. registration checklist](docs/us-registration.md)

For playback acceptance, use a film and program embedded on another origin. Verify the preview limit, restored access, title navigation and captions after a cold start. Exercise a larger film and concurrent playback while checking media errors and Container usage. [Browser and public playback measurements](docs/web-audit-2026-11-21.md#public-tunnel-rehearsal)
