# Stream roadmap

## Up next for embeds and storage

Today filmmakers can choose between two poster designs and copy a responsive player or link to it. Stream sizes the frame from the details and lineup. R2 is the only connected storage provider. The social previews, new poster designs, height control, Mini and additional providers below are proposals. Use the [0.3.1 compatibility checks](docs/embed-compatibility.md) as the starting point.

| Feature | What filmmakers get | First milestone |
| --- | --- | --- |
| [Embed compatibility across websites](docs/embed-compatibility.md) | Custom HTML passed sandbox checkout for films and programs on published HTTPS WordPress pages. The regular Embed block showed a public address viewers could copy. | Next, check WordPress.com, other themes, restricted author roles and physical phones. Revisit Squarespace, Wix and Webflow when test sites are available. |
| [Share a film or program on social media](docs/embed-compatibility.md#social-sharing) | Use **Copy player link** for posts, messages and websites. Show the artwork, title and a short description wherever the app supports a preview. A tap opens the player and offers. | Add social cards to public players and thumbnails to oEmbed responses. Keep discovery working when apps add tracking parameters. Only revisit registry submission if a specific platform needs it. |
| [Match the poster and player to your film](docs/poster-designs.md) | Five more designs for films and programs. Start with a black, white and gray 27 × 40 film poster. Use it as is or tweak the colors, title font and alignment. Save your look as the default for that title or use it on just one site. | Try Still Frame and Title Card on a film and a four-film program. Compare the original, customized and reset posters in the preview and pasted player on phones and desktops. |
| [Choose how tall an embed can be](docs/embed-options.md#1-set-a-maximum-height) | Keep the full poster and credits, but decide where scrolling starts. Use a different height on each site. | Cap a long program at 480 px. Check the live preview against the pasted iframe and reach the last title, checkout and downloads. Existing embeds keep their sizing. |
| [Mini player](docs/embed-options.md#2-build-mini) | A thumbnail, title and play button. After the preview, rent or buy and check out in the same video-sized space. Works for films and programs. | Run a rental and purchase at 640 × 360 and 320 × 180. Keep every field legible and offer a larger checkout when a bank or browser needs it. |
| [Choose where films live](docs/storage-options.md) | Keep Cloudflare R2 or connect an existing private bucket. Start with Amazon S3, then test Backblaze B2 and DigitalOcean Spaces. | Play a film from S3 alongside an R2 film in one program. Prove that changing the default keeps earlier purchases and screening links working. |
| [Use storage you own](docs/storage-options.md#storage-at-the-studio) | Copy a finished film from a Synology or TrueNAS system. Explore direct playback from a self-hosted server for studios that can keep it online. | Take the NAS offline after copying and finish a screening. Test direct playback separately with Garage and Ceph. |

## Released · [0.3.1](https://github.com/aindaco1/stream/releases/tag/v0.3.1)

Filmmakers can copy a player link or responsive HTML. Compatible editors can discover public players through oEmbed. Viewers can open checkout or a purchase in a new tab. See [what we verified](docs/release-evidence/v0.3.1.md).

## Released · [0.3.0](https://github.com/aindaco1/stream/releases/tag/v0.3.0)

This version adds personal invitations and group screening reports, browser-bound resume, screening watermarks and a clearer picture of who earns what. The homepage demo works without a card. The FAQ shows estimated fees, storage and request costs. [Changelog](CHANGELOG.md) · [Audit, approval and rollout](docs/release-evidence/v0.3.0.md)

[Platform #88](https://github.com/aindaco1/dust-wave-platform/pull/88) and [Stream #47](https://github.com/aindaco1/stream/pull/47) shipped on December 13, 2026. Hosted checks covered the five public pages, sharing image, demo rental and purchase, playback and download.

## Remaining checks after 0.3.1

These follow-ups need a real account, an external service or a physical device.

| Next step | Acceptance |
| --- | --- |
| [Public previews](docs/embed-compatibility.md#social-sharing) | Share a test film and program on a phone. Check the card, tap through to a sandbox rental and confirm that fetching the card alone records no play. Keep invitations, sign-in links and order links out of preview services. |
| Payments | Reconcile two otherwise identical new marketplace orders, one with a tip. Confirm the filmmaker’s net is the same and check payout, refund and platform income totals. Preserve earlier orders. |
| Filmmaker signup | Complete signup from a real inbox. Check the version 3 receipt, arrival in Settings, storage setup and both Stripe paths. The automated signup check uses local fixtures. |
| Homepage demo | The resize fix passed repeated mobile WebKit checks. Repeat rental, purchase and download on a physical iPhone. |
| Screening invitations | Verify delivery to separate inboxes, opening on a second device, password entry, limits and revocation on the hosted player. |
| Private screening watermarks | Verify one marked invitation and one shared link on the hosted player. Confirm a program keeps the same code throughout and old links stay unmarked. |
| [Progress by invitation](docs/screening-link-analytics.md) | Review disclosure requirements. Check the notice, reporting on Play, cross-device deletion and group-only reporting for links without a guest list on a hosted film and program. |
| Vimeo import | Get partner access for other members’ files and verify an owned original and a streaming-only copy before enabling import. |
| Cloudflare reporting | The hosted OAuth client is public and verified. Test authorization, the first report, renewal, separate billing access and disconnect with a filmmaker account. |
| Validate the audience reports | Compare a full program viewing and individual downloads with the edition and period selected. Test open and password-only links, ten-start retention and the separate daily rule for ten distinct invited addresses. Leave historical download counts unavailable. |
| Verify real devices | Complete screen reader, mobile keyboard, touch, captions, long-film and TV handoff checks. Keep any hardware results separate from the automated checks. |

## Planned features · Viewing devices and screening downloads

Build these in **Screening Links → Shared links** for films and saved programs. Reuse the [invitation and group reports](docs/screening-link-analytics.md) and their [dashboard refresh](public/analytics-refresh.js). Today, screening links allow streaming only.

### 1. Show what an invited guest watched on

Show **iPad · Last watched May 8** beside the invited address. For a program, show the last device for each film. If someone watches most of a film on an iPhone and later plays a minute on an iPad, keep their best coverage and show the iPad as the last device. A forwarded invitation still reports under the original address.

- Have the [player](public/screener.js) send one broad label with its existing progress report. Use **iPhone**, **iPad**, **Android phone**, **Android tablet** or **Laptop or desktop** when supported by [browser signals](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Browser_detection_using_the_user_agent). Use **Unknown** when ambiguous. [iPad Safari can identify itself as a Mac](https://webkit.org/blog/9674/new-webkit-features-in-safari-13/).
- Pass the label with the invitation context to [`recordSharedProgress`](src/screener-store.js). Accept only the listed values and save the label on the existing `screening_progress` row when measured playback advances. Ignore opens, admissions, downloads and duplicate reports. Skip device collection on links without a guest list. Store no raw browser strings, IP addresses, location or fingerprints for this feature.

### 2. Let a filmmaker offer a download on one link

Add **Allow downloads** to the [shared film and program form](src/film-workspace.js). Store one flag on `screening_links`, off for new and existing links. Let the owner change it under **Shared links**. Explain that guests can keep a saved copy after access ends. Turning it off stops further delivery and preserves prior counts.

1. Start with one film. Offer **Download screening copy** alongside **Play** after unlock. Reuse the [browser check and admission](src/screener-viewer.js). Whichever action comes first uses one screening. Retries and playback in that active session share it. A download alone records no viewing progress.
2. Prototype streaming one MP4 from the [screening renderer](src/media.js) with the link’s watermark setting. Extract the [file delivery and cancellation logic](src/server.js) for reuse. Check the permission, guest, active session and pinned cut on the server before and during transfer. Keep originals purchase-only. If the source is streaming-only or the required mark can’t be applied, leave downloads unavailable.
3. Apply the same action to each film in the saved lineup under one admission. Leave opening and closing clips and ZIPs out of the first version.

### 3. Report downloads separately from plays

Ship these figures with the download control. Count each full file Stream finishes sending, including repeats. Skip clicks, header checks, partial transfers, failures and cancellations. Offline viewing is unknown. Keep [purchase counts](src/audience.js), watch time, audience thresholds and sales unchanged.

| Under Shared links | What the filmmaker sees |
| --- | --- |
| Personal invitation | **Downloads** and **Last download** per guest and film, even without playback. Use the existing link-specific guest ID and store these counts separately from watch progress. |
| Open or password-only link | Totals per link and film only. Extend `screening_link_daily`. |

**Before release.** Explain what the filmmaker sees before Play or Download. Update the [privacy policy](src/privacy-policy.js) and FAQ. Preserve earlier sessions’ disclosures and leave historical data blank. Apply [Delete my progress](docs/screening-link-analytics.md#privacy-and-deletion) across devices to both personal reports. Clear them on guest removal, revocation, link expiry or after 30 days, whichever comes first.

**Acceptance checks.** Extend the [screening tests](test/screening-import.test.js) in three passes.

- Watch on two devices, retry a progress update and delete history across both. Confirm an unplayed invitation shows no device and a password-only link shows no guest rows.
- Compare two links to the same cut with downloads enabled on only one. Interrupt a transfer, then finish two copies without pressing Play. Expect one admission, two downloads and zero plays. Check the watermark, sync, memory use and playback during a feature-length transfer.
- Reorder a program and verify the original link still delivers the saved films. Turning downloads off, pausing, removing a guest, revoking or expiring the link must stop delivery. Verify rentals and [purchased downloads](test/program-catalog.test.js) still work.

## Planned feature · Optional comments on screening links

Use Vimeo’s review page as a reference. A viewer should be able to flag a moment in a film, and the filmmaker should be able to jump straight to it.

- **Set it per link.** Add an **Allow comments** checkbox to new and existing film and program screening links. Leave it off by default. Turning it off stops new comments and keeps earlier feedback available to the filmmaker.
- **Leave a comment.** When a viewer starts a comment, capture the current playback time. Let them remove the timestamp for a general note. Show who can read it before they post. For the first version, feedback goes privately to the filmmaker.
- **Review feedback.** Under **Screening Links**, show each link’s comment count and comments, when they were posted and any playback timestamps. Sort by newest or by timecode. Selecting a timestamp opens the filmmaker’s preview at that moment in the original cut. For programs, show the film title and use the time within that film.

**Check before release.** Try two links to the same film with comments enabled on only one. Then leave a note at 01:30 in two different films in a program. Each timestamp should open the right film without using a guest’s screening. Check both personal invitations and shared links, with and without passwords. Shared links should still work without an email address.

## Available on Stream

The November 26, 2026 release (UTC) added filmmaker-managed coupons, separate SRT tracks and rental watermark lookup. [Stream release PR](https://github.com/aindaco1/stream/pull/42)

| Shipped | What a filmmaker or viewer can do |
| --- | --- |
| Coupons | Limit a code to one film or program, one kind of offer, a date or a number of uses. A 100% code grants the usual rental or purchase. We confirmed both in Stripe’s sandbox, including recovery and the purchase download entitlement. [Coupon FAQ](https://streamyourfilm.com/faq#coupons) |
| Uploaded subtitles | Offer multiple tracks in the same language alongside embedded captions, including separate dialogue and SDH tracks. [Subtitle FAQ](https://streamyourfilm.com/faq#subtitles) |
| Optional rental watermark | Show an eight-character order code inside the picture. Support can trace it in **Platform analytics → Rental watermark lookup**. Local crop and re-encode tests recovered the code from square and 4:3 footage. [Renderer and lookup tests](docs/rental-copy-protection-plan.md#2-trace-a-watermarked-rental) |

**Next playback check.** Match the code from a team-controlled hosted rental to its checkout in super-admin. Check a preview, an unmarked rental and a purchase alongside it. Verify caption selection, sync after a seek and watermark legibility on the physical receivers listed below.

## Download protection decisions

| Decision | Evidence and next action |
| --- | --- |
| Keep ordinary rentals on the current encrypted HLS path | Originals stay private and original-file downloads require a purchase. In the sandbox, Dust Wave Downloader saved the paid viewing copy, including the mark when enabled. Stock yt-dlp failed on the public rental embed and saved an intentionally accessible AES-128 HLS control. Rotating keys still gives an authorized player the keys needed for playback. [Test cases](docs/rental-copy-protection-plan.md) · [HLS specification](https://datatracker.ietf.org/doc/html/rfc8216#section-6.3.6) |
| Keep download pacing out of production | Both settings tested still allowed a complete save. On a 90-minute rental, three ordinary seeks took 3.48–4.86 seconds with the larger allowance and 0.26–0.42 seconds without it. Revisit only if a new approach can distinguish bulk saving while preserving seeking and TV handoff. [Pacing trials](docs/rental-copy-protection-plan.md#3-test-the-proposed-download-slowdown) |
| Make Dust Wave Downloader honor Stream rentals in its own release | Use the Stream player's existing rental state to show “Playback only” for that player and decline a save. Test a rental beside a preview, the public demo and a purchased download. This costs no extra Worker calls. Keep an independent downloader in the sandbox test because other tools can ignore the signal. [Player implementation](public/app.js) |
| Offer a stronger screener if filmmakers need it | Try an optional 540p ceiling in the existing marked render and judge the result on a TV. If short or cropped leaks repeatedly defeat visible codes, evaluate forensic watermark recovery offline. Signal's capture protection relies on native app controls that a web embed cannot set. [Open-source watermark, player and capture research](docs/rental-copy-protection-plan.md#open-source-projects-worth-borrowing-from) |
| Evaluate DRM if a distributor requires blocking ordinary downloaders | Estimate packaging, license delivery and device support before committing. Widevine's direct cloud service has no access or transaction fees and requires an agreement and a license proxy. Apple's FairPlay requires production approval and key delivery. [Widevine](https://developers.google.com/widevine/drm/overview) · [FairPlay](https://developer.apple.com/streaming/fps/) |

## Watching on a TV

**First, establish which TVs play a rental from the existing embed.** Stream already offers Safari AirPlay, a browser TV picker where supported, and a private rental link for handoff. The receiver uses an expiring playback lease. An earlier rehearsal reported Safari advancing a paid rental on a physical Roku Ultra. Physical Google Cast output and the appearance of captions and the revised watermark on the TV still need confirmation. [Player handoff](public/airplay.js) · [Receiver rehearsal](https://github.com/aindaco1/stream/pull/23) · [Google Cast media support](https://developers.google.com/cast/docs/media)

Run one marked two-film program on a Roku Ultra over AirPlay and on a Chromecast or Google TV device over Cast. Start on the phone, seek, change titles, return to a title with both ordinary subtitles and SDH, switch tracks, disconnect and resume. Read the watermark and captions on the television itself. Confirm the viewer keeps the same rental and that expired access stops further playback. Publish a short compatibility table in the filmmaker FAQ with the receiver model, sender browser, and observed result.

**Then decide whether viewers need an installable TV app.** Ask filmmakers which devices their audiences use and where handoff fails. Choose one platform for a prototype. The first useful app lets someone open an existing rental on the couch, resume the correct program title, select captions with the remote, and see when access expires. Reuse Stream's order, program edition and media authorization. Check platform rules and the effect on filmmaker payouts before committing to a storefront.

| Candidate | First decision |
| --- | --- |
| Roku | Verify how Stream's filmmaker-owned checkout fits certification. Roku requires Roku Pay for transactional apps and on-device authentication. An off-device activation code alone would not meet its published requirements. AirPlay-to-Roku can be tested independently. [Roku certification criteria](https://developer.roku.com/dev/docs/certification) |
| Apple TV | Evaluate a tvOS app for viewers who already rented on a filmmaker's site. Verify the proposed access flow under the video reader-app rules, then test remote navigation, subtitles and resume on Apple TV hardware. [App Review Guidelines, section 3.1.3(a)](https://developer.apple.com/app-store/review/guidelines/#reader-apps) |
| Android TV / Google TV | If Cast testing reveals demand for watching without a phone, prototype a remote-first player on one supported device. Track Fire TV, Samsung Tizen and LG webOS as separate candidates as device requests come in. [Android TV design and development](https://developer.android.com/tv) |

## Other ideas

| Viewer or filmmaker need | Smallest useful next step |
| --- | --- |
| A faster first visit to Dashboard and Settings | Dashboard and Settings now run beside their SQLite data. In a signed-in Helium check with the media container idle, controls appeared in 1.24 seconds going to Settings and 1.28 seconds returning to Dashboard. Repeat from a fresh sign-in and record Worker and SQLite operations across several visits. [Dashboard release](https://github.com/aindaco1/stream/pull/39) |
| Reliable playback on cellular and accessible checkout | Time first frame, seeking and program transitions on a physical phone with a feature-length film. Exercise the actual payment fields, error recovery and captions with VoiceOver and TalkBack. Fix the first reproducible point where a viewer gets stuck. [Web audit](docs/web-audit-2026-11-21.md#priorities-before-a-public-release) |
