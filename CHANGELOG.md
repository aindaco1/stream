# Stream changelog

## 0.2.0 · Awaiting approval

[PR #46](https://github.com/aindaco1/stream/pull/46) · [Audit and release checklist](docs/release-evidence/v0.2.0.md)

### For filmmakers

- Share an unpublished film or saved program lineup without checkout. Set an expiry, password, invited emails and screening limits. Pause, resume, remove a recipient or revoke a link.
- Review revenue, sales and watch time on the Dashboard. Compare starts, completion, retention, buffering and failures by audience, cut and period. See which program titles viewers watched and downloaded. Whole-program ZIPs count separately.
- Edit films and programs directly in Details, Price, Screening Links and Analytics. Switch tabs without losing the tab row’s position. Edit titles, preview poster templates with the embed renderer, adjust framing, and manage credits and SRT tracks in place. Save controls reflect actual changes, including reversions.
- Keep prices optional for private screenings. See missing publication requirements, unpublish, archive and restore titles. Earlier purchases, unexpired rentals and existing screening links keep their access.
- Review Storage, Payments and Coupons together in Settings. Connect optional R2 reporting, check account allowances and payment status when available, and compare storage-only costs with the forecast for storage and requests.
- Connect Vimeo when enabled, select specific films or all eligible videos, review storage and rights, and track transfers in Library. Imported films start private. Streaming-only copies cannot be sold as original downloads.

### For viewers and operators

- Watch private screenings in a dedicated player. Verify an invited email with a one-time code and resume within the admission window. One admission covers the entire saved program.
- Updated the homepage, signup, FAQ and privacy policy. The public sitemap contains only the homepage, FAQ and privacy policy. Private links and workspaces remain excluded.
- Hardened screening forms, private response headers and Vimeo authorization. Updated the Cloudflare development tools and added automated dependency, accessibility, keyboard, layout and discovery checks.
- Added storage for screening access, aggregate audience data, download counts, import jobs and encrypted provider credentials. Preserve the existing vault and Durable Object. Downloads predating the new counters cannot be reconstructed.
- Vimeo import and Cloudflare OAuth require separate operator setup. Direct uploads and guided reporting tokens remain available. See [hosting and recovery](docs/origin-cloudflare.md).

Earlier pilot changes are recorded in the [roadmap](ROADMAP.md), [payment operations log](docs/stripe-pilot-operations.md) and Git history.
