# Stream changelog

## 0.2.0 · Awaiting approval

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

Earlier pilot changes are recorded in the [roadmap](ROADMAP.md), [payment operations log](docs/stripe-pilot-operations.md) and Git history.
