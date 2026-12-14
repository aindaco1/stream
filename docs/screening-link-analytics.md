# Screening link reports

Opening an invitation doesn’t use a screening. When a guest presses Play and Stream grants access, that admission covers the whole film or program. While the link stays active, the guest can resume in the same browser with its saved site data without using another screening. The link’s deadline applies to both the browser cookie and the saved position. Finishing playback or deleting progress ends that screening. Starting over, clearing site data or using a different browser requires another available screening. The filmmaker’s progress report still has its own 30-day limit.

Stream issues a fresh random cookie when the viewer unlocks a screening. The server checks its hash against the access record for that link. The server enforces the deadline, guest list and screening limit. Changing a saved playback position or a cookie’s expiration date can’t extend access. A copied cookie alone can’t resume playback. Keep invitations private. They can still grant access on a different device.

## Browser checks

The [release checklist](release-evidence/v0.3.0.md) covers enrollment, privacy review, testing and rollback.

Stream uses Worker Core 0.23.0 from the pinned Dust Wave Platform submodule. The shared code reads unambiguous cookies and creates and verifies P-256 browser proofs. Stream owns enrollment, key storage, challenges and screening limits.

- When the guest unlocks the link, the browser stores a non-exportable signing key in IndexedDB for that link. Stream saves only the public key. HTTPS or a local secure context and site storage are required. A new key cannot inherit an already bound admission.
- Returning to the player signs a single-use challenge scoped to the cookie, link and requested page. It expires after two minutes. Only a verified page gets the play and deletion controls or the active session and private media path. Relative HLS requests still require the live cookie and admission. Keep screening paths out of logs.
- The check runs silently and never consumes a view. It protects against copying cookies alone. Access to the original browser or its scripts can still allow playback. The browser removes expired keys on the next check.
- After upgrade, an older unbound screening requires the original invitation or unlock once. A still-valid admission stays on that browser. Rolling back requires the previous Stream code, lockfile and Platform pin together. This removes the browser check. Keep the additive database fields and follow the [transfer rollback steps](stripe-pilot-operations.md#platform-tip-fees) before running old workers.

Run `STREAM_SCREENING_BROWSER=1 npm test` for playback, cookie-only access from a second browser profile, resume and admission limits for both films and programs.

## Links without a guest list

Each film or saved program link has its own totals under **Shared links**. You can require a password. We don’t ask for an email or show individual rows. If only one person has a link, you may be able to infer their activity from its totals.

- **Link visits** counts openings in a browser without a current cookie for that link. Refreshing the page with the same cookie adds nothing.
- **Granted** counts new admissions, which use the screening allowance. Resuming a screening doesn’t use another admission.
- **Starts** counts screenings where the player reported playback. One program counts once even if the viewer starts every film.
- **Average watch time** divides the time played across the screening by starts. It includes opening and closing clips.
- **Watched at least 90%** uses the share of all starts that covered at least 90% of each film. Skipping ahead won’t count skipped scenes. Opening and closing clips have no completion bar.

The server keeps daily counts for each link and title. For unfinished screenings without a guest list, the browser access record keeps each title’s first reporting day, sequence number, seconds played and seconds covered. That keeps a return visit from duplicating starts, time or completions after the seven-day samples roll into daily totals. The counters clear when the screening ends or the access record is removed.

Per-link counts begin with 0.3.0, including for existing links. Earlier reports can’t be reliably assigned to a link. Local cards marked **Sample data** include simulated figures.

## Email invitations

In **Screening Links**, add up to 100 addresses under **Invited emails**. Type a comma, space or Enter after each address or paste a list. You can remove individual addresses before creating the link. Leave the list blank for group reporting only. A password or watermark doesn’t change reporting.

Choose **Send invitations** to email each guest a separate link and the optional password. While the link is active, guests can use it on another device if they have screenings left. Links last 30 days by default, adjustable from 1 to 365 days. The link identifies the invitation. If someone forwards the email, the next person’s viewing counts toward the same limit and appears under the original address. Earlier links that asked guests to request a one-time email still work as before.

Under **Shared links**, the filmmaker can choose **Show password** and **Copy password** on new active or paused screenings. Looking up a password doesn’t send email, grant access or count as a visit. The viewer check still uses a salted hash. The dashboard fetches a separate encrypted copy on demand, scoped to the owner, title and link. Revoking the link deletes that copy. Expiration blocks the lookup immediately and the next cleanup deletes the copy. Earlier links only have a hash.

The player explains what the filmmaker sees before the guest presses **Play film and share progress** or **Play program and share progress**. Reporting applies to every new screening by invitation, including new starts on existing links. An earlier session keeps its original setting until it ends. We don’t reconstruct past activity.

## Reading Shared links

- **Watched** shows the most of a film someone played in one shared screening, including resumes. Replaying a scene or skipping ahead doesn't increase the percentage. Separate screenings don't add together.
- **Last watched** shows the date of the latest playback update in the filmmaker's time zone. An idle player doesn't move the date forward.
- **Screenings** counts distinct screenings with measured playback. A whole program counts once. A screening limit counts admissions, so a failed start can use an admission without showing up here.
- **Programs** keep the saved order and show the best progress for each film. We count a film as watched at 90% coverage. Opening and closing videos stay out of the film total.
- **Access granted · Playback unconfirmed** means your guest pressed Play and Stream granted access, but there's no measured progress to show. Opening the invitation alone won’t trigger it. This status uses the existing browser access record. It clears when that record expires or the guest deletes their progress.
- **No viewing activity** means there’s no current record to show. The guest may never have started, or their record may have expired or been deleted.

Figures refresh every 30 seconds while the dashboard is visible. The player reports when playback starts, about five seconds in, then about every 30 seconds. It also sends updates on pause, when the connection comes back and when the viewer leaves. Each report includes playback so far. A later report can fill in a gap without counting another screening.

If the browser blocks reports, the numbers can be incomplete. Access, video delivery and finishing a screening don’t count as measured watch time. The player can still go on to the next film in a program.

## Privacy and deletion

The [player](../src/screener-viewer.js) associates playback with a personal invitation and screening. The [store](../src/screener-store.js) checks access again when saving a [validated progress report](../src/audience.js). It keeps a separate summary for each shared screening and title using a link-specific invitation identifier. It doesn't reconstruct viewing from watermarks, past group reports or email verification.

Under **Viewing privacy**, confirming **Delete my progress** removes all individual summaries for that guest and invitation and ends their active sessions across devices. A new screening reports progress again and counts toward any limit. Removing a guest or revoking a link clears the corresponding summaries. Summaries expire after 30 days or at link expiry, whichever comes first. Expired summaries disappear from reports immediately and the maintenance sweep deletes them.

**Analytics** includes totals from links without a guest list immediately. When those links have fewer than ten starts for a title in the selected period, we withhold the timeline. Invited screenings have a separate rule. Only completed UTC days with at least ten distinct invited addresses for that cut or program title qualify. Open-link activity never unlocks a smaller group of invited viewers. Deleting shared progress doesn't change group reports or screening limits.
