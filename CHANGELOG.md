# Stream changelog

## Unreleased

- Share published films and programs from the dashboard or player. Public previews use the selected details and artwork. See [Social sharing](docs/embed-compatibility.md#social-sharing).

## 0.3.2 · Screening invitations and analytics

- Keep incomplete email addresses in the invitation field for correction. The limit stays at 100 guests.
- Choose 25, 50 or 100 rows per page in the admin directory. All is available for up to 250 entries.

## 0.3.1 · Embeds and checkout

[December 13, 2026](https://github.com/aindaco1/stream/releases/tag/v0.3.1) · [Verification and rollout](docs/release-evidence/v0.3.1.md)

### Hosted update · Screening passwords

- Forgot a screening password? Open the film or program, go to **Screening Links → Shared links** and choose **Show password**. You can copy it there. It hides again after 30 seconds or when you switch browser tabs.
- This works for new active and paused links, including email invitations. Stream keeps an encrypted copy for the filmmaker. Revoking or expiring the link ends access to that copy. Earlier links still work, but their passwords can’t be recovered.

### Hosted update · Site and checkout guidance

- Clarified site compatibility, checkout in a new tab, screening limits and cost estimates on the homepage and in the FAQ. The privacy policy explains what a website editor can keep and what passes between checkout tabs.
- When a payment field fails to load, the player points viewers to the same checkout in a new tab if that option is available. The program offer explains individual and ZIP downloads. An empty screening room directs invited guests to their private link.
- Updated filmmaker and operator guides to distinguish hosted features, sandbox results and work still on the roadmap. No change to payments, access rules or the filmmaker agreement.

### Original release

- For published films and programs, choose **Copy player link** for a website field that asks for a URL, or **Copy embed code** for HTML. Editors that support Stream’s [oEmbed discovery](docs/embed-compatibility.md#paste-a-player-link) can build the player from the link. New snippets fit narrow columns even if the editor removes inline styles.
- Viewers can move checkout to a new tab and finish the same order. The original player checks payment before it unlocks. A buyer whose site blocks downloads can open the purchase in a new tab and try again.
- New film embeds leave more room for bank verification on phones. Repaste the code to update an existing page. On WordPress, use Custom HTML. If the regular Embed block stops the player from loading, viewers can copy the public address into a new tab. The [published page check](docs/embed-compatibility.md#check-a-published-page) flags common layout and sandbox issues.
- A return from the bank now clears payment parameters even if the site drops the order number. Stream checks payment with the server. A successful redirect alone can’t unlock a film.
- The optional downloader check distinguishes a cached public preview from a new download during a rental. Only an exact match to both verified public previews passes.
- The homepage example now resizes between checkout steps on the next animation frame to avoid repeated layout warnings in mobile WebKit.
- The filmmaker FAQ shows where to paste a link or code and how to troubleshoot a cropped player, a stalled checkout or a blocked download.

## 0.3.0 · Hosted release

[December 13, 2026](https://github.com/aindaco1/stream/releases/tag/v0.3.0) · [Audit and release checklist](docs/release-evidence/v0.3.0.md) · Changes since [0.2.0](https://github.com/aindaco1/stream/pull/46)

### Dashboard, signup and earnings

- Platform analytics now separates Stream income from filmmaker earnings. Compare daily sales and tips, rank filmmakers, and open a filmmaker’s report to see how each film and program did.
- **More columns** keeps the Filmmakers table headers readable. Scroll across to see the extra figures while the filmmaker stays in view.
- Vimeo import shows **Coming soon** by default on the dashboard, homepage and FAQ, including locally. Filmmakers can still upload originals directly.
- The footer links to the filmmaker agreement, privacy policy and new subprocessor list. The homepage no longer links to the repository.
- New signups use version 3 of the filmmaker agreement. It covers film rights, private screenings, viewer information, fees on platform tips, account closure and existing orders. Earlier editions and acceptance records stay intact.
- The privacy policy explains who sees screening progress, how long records last and which services handle data.
- Estimate monthly R2 read and write costs in the FAQ. Pick an average watch time to compare 1,000 to 200,000 views. Storage settings link straight to the chart.
- The local sample dashboard now uses the same sales and fee reports as Stream. Film, program and screening totals share the same sample plays.
- Stream covers the additional card processing and tax calculation fees on platform tips for new marketplace sales. The FAQ, transfers and dashboard show the filmmaker’s share. Earlier orders keep their terms.

### Private screenings and the public site

- Film and program screenings check a browser key on return. A copied cookie alone can’t resume playback. Guests with older sessions may need to open their invitation once after the update.
- The homepage explains how optional platform tips fund Stream. In the FAQ, compare your estimated earnings at five prices with and without a tip, and see 2027 storage costs by library size.
- Pick up an unfinished film or program in the same browser until the screening link expires. You can close the tab and come back days later without reopening your email or using another screening.
- See visits, screenings granted, starts, average watch time and completion for each film or program link without an email list. Adding a password makes no difference to reporting.
- Invited viewers can clear their history under **Viewing privacy**. They confirm before playback ends on all their devices.
- Previews and checkout work even when analytics are blocked. Private programs still advance to the next film. Playback reports catch up after a brief outage. **Playback unconfirmed** distinguishes an invited guest getting access from actually watching.
- Sign-up, sign-in, access recovery and screening emails use Stream’s wordmark and play mark in light and dark mode. Each includes plain text and a single direct link.
- The homepage adds neon blue, yellow, lime and pink accents and a gently moving program illustration. The pause control and reduced-motion preference cover both animations.
- Send each guest one email with their personal film or program link and any password. The link works across devices until the screening deadline, which defaults to 30 days. Existing invitations keep their original access flow.
- Add a watermark when you create a screening link for a film or program. Invite people by email to give each address its own code, or use one code for the whole link. Existing links stay as they are.
- See each invited viewer’s progress automatically for films and programs. Guests see what’s shared before playback. Deleting progress ends the screening across devices. The FAQ and privacy policy explain what’s recorded and for how long.
- Type or paste up to 100 guest addresses in **Invited emails**. Separate them with commas, spaces or Enter and remove individual addresses before creating the link.
- Try renting or buying the sample film on the homepage. You can play the whole film and download a copy without entering payment information. The demo never creates an order.
- See an example rental breakdown, a private screening link, audience retention and a program of shorts. The animated play button loops while you’re looking at it. You can pause it or use your device’s reduced motion setting.

### Accessibility, discovery and security

- The header height and the gap above page content stay consistent across the workspace and public pages. The FAQ uses diagrams, charts and examples. The header mark and favicon match the homepage animation and respect reduced motion.
- Narrow screens with enlarged text get stacked cost comparisons, metrics, subtitle fields and coupon actions. Long selections stay inside their controls in WebKit.
- The five public pages share a branded preview image and have distinct titles and descriptions. Private pages stay out of the sitemap and omit social tags.
- Filmmaker and operator sessions reject ambiguous cookies using the same parser as screenings. The browser suite checks Chrome, Firefox and WebKit, including 200% text and public page anchors.

## 0.2.0 · Hosted release

[PR #46](https://github.com/aindaco1/stream/pull/46) · [Audit and release checklist](docs/release-evidence/v0.2.0.md)

### For filmmakers

- Send a private screening link for a film or a whole program before you publish. Set a password, invite people by email and choose when the link expires and how many times people can watch. Pause it, remove a viewer or revoke the link.
- See how much people watched, where they dropped off and which titles they downloaded. Compare starts, completion, buffering and playback failures by audience, cut and period. A whole-program ZIP counts separately. The Dashboard also shows sales, revenue and watch time.
- Switch between Details, Price, Screening Links and Analytics without losing your place. Edit titles, credits, poster framing and subtitles alongside the preview. The preview uses the same poster as the embedded player. Undo an edit and the save button turns off again.
- Leave prices blank for private screenings. When you publish, Stream points out anything missing. You can unpublish, archive or restore a title. Existing purchases, active rentals and private links still work.
- Check Storage, Payments and Coupons in Settings. Turn on R2 reporting to compare storage costs with the estimate that includes requests. See your allowances and payment status when Cloudflare gives Stream access.
- If Vimeo import is available, pick individual films or all eligible videos. Check storage, confirm your rights and follow progress in Library. Imported films start out private. You need the original file to sell downloads.

### For viewers and operators

- Watch a private screening in its own player. If the filmmaker invited you by email, verify your address with a one-time code. You can resume in the same browser for up to 24 hours while you have access. One screening covers the whole program.
- Rewrote the homepage, sign-up flow, FAQ, privacy policy, emails and dashboard help. The public sitemap lists only the homepage, FAQ and privacy policy. Private links and workspaces stay out of it.
- Hardened screening forms, private response headers and Vimeo authorization. Updated the Cloudflare development tools and added automated dependency, accessibility, keyboard, layout and discovery checks.
- Added storage for screening access, aggregate audience data, download counts, import jobs and encrypted provider credentials. Preserve the existing vault and Durable Object. Downloads predating the new counters cannot be reconstructed.
- Vimeo import and Cloudflare OAuth require separate operator setup. Direct uploads and guided reporting tokens remain available. See [hosting and recovery](docs/origin-cloudflare.md).

Earlier changes are recorded in the [roadmap](ROADMAP.md), [payment operations log](docs/stripe-pilot-operations.md) and Git history.
