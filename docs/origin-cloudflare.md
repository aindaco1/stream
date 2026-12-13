# Stream on Cloudflare

**0.2.0 is pending approval.** Follow the [release and rollback checklist](release-evidence/v0.2.0.md) for the full pilot. The signup-only configuration is for initial provisioning. Deploying it over the full service would remove media routes. Keep the original namespace, vault and payment mode throughout the upgrade.

Both deployment configurations use the same Worker, public hostnames and SQLite-backed Durable Object. The object named `pilot-live` owns signups, sessions, encrypted R2 credentials, publications and payments. Its vault key is a stable Worker secret. Filmmakers keep their films in their own R2 buckets.

## Publish the workspace

From a clean Stream checkout with its pinned submodule and supported Node version, run `npm ci`. Set Cloudflare secrets with `npx wrangler secret put NAME --config wrangler.edge.jsonc`. Keep an encrypted recovery copy of the vault key and viewer signing key in the operator's secret manager. Generate independent 32-byte base64url values using a password manager or cryptographic random generator.

| Workspace setting | Value |
| --- | --- |
| STREAM_VAULT_KEY | Stable 32-byte base64url key for the private R2 credential vault |
| STREAM_TURNSTILE_SITE_KEY, STREAM_TURNSTILE_SECRET_KEY | Managed widget authorized for streamyourfilm.com |
| RESEND_API_KEY, STREAM_RECOVERY_FROM | Sending key and verified sender |
| STREAM_ADMIN_EMAIL | Operator email for the separate admin login |

Run `npx wrangler deploy --config wrangler.edge.jsonc` to publish signup, sign-in, the agreement and FAQ. Open the public home and verify a real email sign-in. Check both the filmmaker and admin paths. During this phase the viewing hostname returns an explicit temporary-unavailable response.

## Enable the full app

The full configuration requires Workers Paid and Cloudflare Containers with a Linux/amd64 image. Use a Docker-compatible builder. The app starts one named container on demand. Cloudflare stops it two minutes after its controlling object becomes inactive. Sign-in, the filmmaker Dashboard and Settings, platform analytics and idle payment checks run beside the ledger in the Durable Object. The Worker serves workspace scripts and styles directly from its static assets binding. Opening a preview, uploading a film or submitting a provider setup form uses the container. Its disk holds transient process data. Each setup or payment operation commits to the same Durable Object used by the initial workspace. Signed media grants and paid access survive compute restarts.

| Additional setting | Value |
| --- | --- |
| STREAM_RENTAL_SECRET | Stable independent 32-byte base64url viewer signing key |
| STREAM_STORE_TOKEN | Independent 32-byte base64url internal storage bridge secret |
| STREAM_MAINTENANCE_SECRET | Independent 32-byte base64url private maintenance secret |
| STRIPE_CONNECT_SECRET_KEY, STRIPE_CONNECT_PUBLISHABLE_KEY | Matching live platform keys |
| STRIPE_CONNECT_WEBHOOK_SECRET, STRIPE_PLATFORM_WEBHOOK_SECRET | Distinct signing secrets for the live connected-account and platform destinations |
| STRIPE_CONNECT_CLIENT_ID | Live Connect client ID for the existing-account OAuth path |
| VIMEO_CLIENT_ID, VIMEO_CLIENT_SECRET | Optional OAuth client for [Vimeo import](#vimeo-import) |
| CLOUDFLARE_OAUTH_CLIENT_ID, CLOUDFLARE_OAUTH_CLIENT_SECRET | Optional Stream OAuth client for read-only R2 usage reporting |
| STREAM_SALES_TERRITORIES | Approved sales territories. Use `closed` while configuring checkout. An unset value also closes new sales. |

On a Mac using Podman, set `WRANGLER_DOCKER_BIN` to the absolute path of `deploy/podman-docker` and set `DOCKER_HOST` to the Unix socket reported by `podman machine inspect`. The adapter handles Wrangler’s Docker build flags and records the registry manifest digest returned by the push. Podman’s local image digest can differ from the published image after compression.

Install the additional secrets on the same Worker. Run `npx wrangler deploy --config wrangler.full.jsonc`. The container needs the network namespace and filesystem isolation supplied by Bubblewrap. Its entrypoint verifies that the decoder cannot see the private storage network, application files, process list or service secrets. It then decodes a generated 16 × 16 white frame through the isolated film input before opening either application port. It reports readiness only after both services respond. Run `node scripts/check-hosted-runtime.js` with the private maintenance secret to verify the public edge and media origin separately. The probe wakes one sleeping instance and reads the release and sales territory supplied by the running application. Set `STREAM_EXPECT_RELEASE` and `STREAM_EXPECT_TERRITORY` to assert them after a rollout. Run `npm run check:edge` to exercise the signed-in pages against the full Worker entry point with a disposable ledger and no media container. A host where the kernel disallows that isolation fails startup. Verify an actual decode, seek, caption switch, and a first-time signup to its saved dashboard on the deployed build.

Only the two public application ports receive viewer traffic. The Worker makes authenticated maintenance calls on a separate private port whenever a 15-minute check finds work due. The internal storage address is intercepted inside the container's network. Each FFmpeg process runs in a separate network and PID namespace, sees a single bounded source socket, and receives a cleared environment. The vault key stays in the Durable Object. On a new Worker version, the next media request starts the application with the deployed image and current secrets. For ordinary updates, Cloudflare gives active Durable Objects up to five minutes to pick up a deployment. For a controlled key or territory cutover, use Wrangler’s `--durable-objects-code-update-mode immediate` after checking for in-flight work, then verify the running release and territory.

## Recovery and operations

Cloudflare's SQLite Durable Objects support 30 days of point-in-time recovery. Record a recovery bookmark before a schema change, and preserve the namespace ID and exact vault key across deployments. A restored financial ledger can predate real Stripe charges or transfers. Close new sales, stop reconciliation while recovering, compare Stripe's records with the restored ledger, and reconcile outstanding grants and transfers before reopening. Rolling back to the previously working full release keeps existing buyers' playback and download routes. The edge-only deployment supports sign-in and omits playback.

Measure cold startup, throttled queues, media errors and service duration on the production instance. Configure a Workers usage notification for the operator. Containers bill provisioned memory and disk while running, plus active CPU and eligible egress. The 2-GiB, 1-vCPU instance and the short idle timeout are sized for a small pilot.

[Cloudflare Containers pricing](https://developers.cloudflare.com/containers/platform/pricing/) · [Container lifecycle and temporary disk](https://developers.cloudflare.com/containers/concepts/) · [Private Worker bindings from a container](https://developers.cloudflare.com/containers/configuration/workers-connections/) · [Durable Object point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#point-in-time-recovery-api)

## Vimeo import

Register the operator’s Vimeo app for the filmmaker workspace callback `https://streamyourfilm.com/setup/vimeo/callback`. For a rehearsal, register the corresponding local workspace callback. Configure `VIMEO_CLIENT_ID` and `VIMEO_CLIENT_SECRET` as runtime secrets only after reviewing the Vimeo Developer Addendum and confirming file access on an authorized pilot account. Without the operator connection, the import screen explains how to upload a film directly. The server requests `public private video_files email` to identify the connected account and import its videos. It stores the filmmaker’s access token in the existing encrypted vault. Download URLs stay in server memory. Disconnecting removes the local token and stops pending transfers. [Vimeo API authentication](https://developer.vimeo.com/api/authentication) · [Vimeo Developer Addendum](https://vimeo.com/legal/service-terms/api)

Verify an owned original, a rendition-only title, and an account without download access during pilot activation. Compare an imported film with the original and exercise cancellation while playback on another film continues. Vimeo file availability depends on account permissions, plan and retained originals. [Vimeo file access](https://help.vimeo.com/hc/en-us/articles/12427806914577-About-video-file-download-links-from-the-API)

## Filmmaker storage billing

After verifying the bucket, Stream offers an optional reporting step. Filmmakers can skip it, use the guided account token flow, or authorize storage usage with **Connect with Cloudflare** when available. They never register an OAuth application. The R2 upload key stays limited to the film bucket.

- With OAuth, Stream exchanges the approval code, checks R2 access and shows the first usage report. To add billing, the guide opens a [Cloudflare account token template](https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/) with Billing Read selected.
- Without OAuth, the same guide opens immediately with Billing Read and Account Analytics Read selected. Add Workers R2 Storage Metadata Read for account storage totals. Avoid granting read access to object contents. Cloudflare requires [permission to create account tokens](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/).
- Cloudflare shows the token value once. Paste it in Stream and choose **Verify and connect**. Stream verifies the selected account through the reporting APIs, encrypts credentials and stores the report. Stream checks again about every six hours. A failed check keeps the previous report and retries after an hour. Disconnecting stops checks, removes saved reporting data and requests OAuth revocation. Revoke a manually created token in Cloudflare.

The [OAuth scope catalog](https://developers.cloudflare.com/api/iam/oauth-scopes/methods/list/) currently omits Billing Read. Cloudflare [limits OAuth-created tokens to the approved scopes](https://developers.cloudflare.com/changelog/post/2026-10-01-account-api-token-provisioning/), so Stream does not request token administration privileges.

The hosted Worker runs due reports alongside its existing 15-minute maintenance schedule. The standalone workspace checks for due reports every minute while running. Only the selected bucket’s account is checked. A shared database lock prevents concurrent manual and scheduled refreshes from exchanging the same rotating credential.

#### Optional OAuth setup for Stream operators

To enable **Connect with Cloudflare** in Settings → Storage, [register a Cloudflare OAuth client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) for Stream once per environment.

1. Choose a server-side client with `client_secret_basic`, response type `code` and grant types `authorization_code` and `refresh_token`. Register the exact callback `https://streamyourfilm.com/setup/r2/billing/callback`. For a local rehearsal use the actual workspace origin with the same path.
2. Request `workers-r2.metadata_read` and `account-analytics.read`. Stream requests `offline_access` for renewal and sends an S256 challenge. The client needs no object access, edit permissions or token management. Keep both runtime settings on the Worker so the dashboard and media origin share the configuration.
3. Test with a member of the operator account while the client is private. Verify the domain and make the client public before onboarding filmmakers from other accounts. Test cancellation, a different account, successful usage reporting, refresh and disconnect.

#### Usage and billing estimates

Billing access enables the subscription, default payment-method status and charges where Cloudflare makes them available. An import pauses for a confirmed missing or expired primary method on a self-serve account. A filmmaker with unverified billing must confirm reviewing payment before importing. Card entry stays at Cloudflare. [R2 activation](https://developers.cloudflare.com/r2/get-started/) · [Cloudflare billing](https://developers.cloudflare.com/billing/manage/billable-usage/)

The included 10 GB-month of Standard storage applies across the account. Crossing it incurs usage charges on the existing subscription. The period forecast uses accrued GB-month, remaining time, and observed Class A and B requests. The full-month import estimate assumes the selected Standard objects stay in storage for a month. Stream quotes public USD rates and excludes tax. For example, 8 GB on the account plus 42 GB of new films costs about $0.60 per full month in storage at the December 2026 rate, or $0.74 once the announced new rate applies. Contract customers should use their own pricing. [R2 pricing and effective dates](https://developers.cloudflare.com/r2/pricing/)
