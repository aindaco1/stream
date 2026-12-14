# Film programs

A program puts two or more films from one filmmaker in a single player. Viewers pay once for the lineup. You can also send a private screening of a saved draft without publishing it.

## Creating a program

1. In **Dashboard → Programs**, choose **Create program**. Give it a title, add at least two films from your library and use the arrows to set the screening order.
2. Add an opening or closing video if you like. Choose a video from your library or upload one for the program. These videos play with the films and come with a purchase.
3. Choose a thumbnail or use the first film’s artwork if it has one. Select a **Preview video** and set the length from 0 to 180 seconds. Leave at least one full second after the excerpt. Zero shows the offers right away.
4. Confirm your rights and save the lineup. Check the private preview. For sales, set the program’s own rental price and duration, purchase price or both. Connect Stripe and finish verification before publishing. The films retain their standalone prices.

## Managing a saved program

Open **Dashboard → Programs** and select the program directly. In **Details**, edit the lineup, title, curator, artwork and subtitle tracks. Subtitle changes apply everywhere that film revision appears. Use **Price** for paid offers or leave both prices blank for private screenings. Saving a draft keeps the published lineup and prices in place. Choose **Publish changes** to update the public offer.

For a published program, use **Copy player link** or **Copy embed code**. The player carries your poster and detail choices. A buyer can open the purchase separately if the page blocks a file or ZIP download. See [embedding on your site](embed-compatibility.md).

**Screening Links** captures the saved lineup, including opening and closing videos. A viewer uses one admission across that lineup. Publishing another edition, unpublishing and archiving preserve existing links and earlier purchases. Restore an archive to return it to the private library. Pause or revoke individual links to stop screening access. Keep the original media available.

Guests can resume an unfinished screening in the same browser while the link is active. The optional watermark follows the guest through the lineup. A shared link uses one code. A personal invitation uses its own code and shows the filmmaker progress for each film. Deleting progress ends that guest’s screening across devices.

**Analytics** separates starts for the whole program from starts for each title. Choose the edition and period before comparing reach, completion, watch time or retention. Full individual file responses and ZIP responses count separately, including repeated downloads. Partial transfers and header checks are excluded. On the private screenings report, downloads still refer to purchases of the latest published edition. Choose **Purchases** to compare earlier editions. Download counts start with 0.2.0. Older counts can’t be reconstructed.

For links without invited emails, **Screening Links** counts one start per program screening and shows each film’s completion rate. Email invitations contribute to **Analytics** group reports after ten invited guests watch a title on a completed UTC day. See [screening reports](screening-link-analytics.md). [Release checks](release-evidence/v0.3.0.md)

## What viewers see

| Stage | How it works |
| --- | --- |
| Preview | One excerpt covers the program. Browsing the lineup doesn’t start a preview for each film. |
| Checkout | Viewers can enter a coupon and change or skip the platform tip before choosing an offer. If the bank prompt needs more room, **Open checkout in a new tab** continues the same order. After a payment attempt, use **Check payment** first. |
| Playback | Once Stream confirms the order, viewers can watch in order or jump to a title. **Previous title** and **Next title** move through the program. The player remembers the caption preference where a matching track is available. One rental clock starts at payment for the whole lineup. |
| Purchase | Buyers can download individual files or a ZIP of the originals numbered in screening order, including opening and closing videos. **Open your purchase in a new tab** helps when the site blocks a download. Keep that link private. |

## Acceptance checks

The [published WordPress results](embed-compatibility.md#published-https-staging) cover a specific setup with Stripe sandbox payments. Use the checks below for future changes. Record physical device and live payment results separately.

| Stage | Work and completion check |
| --- | --- |
| 1. Program editor and publication | Store programs and ordered membership in Stream. Reference each existing film and its R2 original. Reuse the upload and thumbnail controls for extras and posters. Give programs a stable embed URL and a version for each published lineup. Verify keyboard and touch ordering, optional slots, artwork fallback, and a private preview before publication. |
| 2. Embed and preview | Render the lineup with one playback element and fetch the chosen film’s details on demand where useful. Exercise posters, subtitles, picture-in-picture, title switching, and the paywall on desktop, in Safari, and on iPhone. Check zero and timed previews, plus two independent embeds on the same page. |
| 3. Checkout, playback, and recovery | Test inline and new-tab checkout with tips, tax and a full discount. At checkout, capture the program version, ordered film IDs and media revisions, recipient, price, and rental terms. On confirmed payment, issue access only to titles in that order. Track revenue once per program order and views against the film played. For a paid order, verify one charge and one filmmaker transfer in the sandbox, including a payment retry, recovery on another device, rental expiry, and an unrelated embed that stays preview-only. |
| 4. Purchased ZIP | Authorize the buyer’s saved order and check availability of its original files before starting. Stream a ZIP64 archive from private R2 reads using an established streaming ZIP writer in store mode. This preserves each original and its embedded subtitles, bounds server memory, and avoids storing a second copy. Use safe, unique filenames and keep bucket URLs private. Test archives above 4 GB, duplicate titles, an interrupted transfer, a changed or missing original, and extraction on macOS and iPhone. Compare extracted bytes with each original. |
| 5. Release and explain | Rehearse edits and unpublishing. A paid order keeps the lineup and terms it purchased, as long as its original files are still available. Taking a program offline stops new sales. If a required source is withdrawn, pause affected new offers and identify the issue to its owner. Verify existing standalone receipts, previews and sales. |

The [local browser rehearsal](../scripts/check-viewer-checkout.js) uses a simulated payment provider, two short films from one filmmaker, a second filmmaker’s standalone film on the same page, and distinct opening and closing clips. It exercises both rental and purchase, title navigation, caption preferences, recovery and ZIP extraction. Program-specific data and UI belong in Stream. Reuse shared platform components where their current behavior fits.

The [filmmaker FAQ](https://streamyourfilm.com/faq#programs) covers creating a program and gives a worked example of its card fees.
