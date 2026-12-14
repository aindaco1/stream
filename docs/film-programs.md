# Film programs

## Managing a saved program

Open **Dashboard → Programs** and select the program directly. In **Details**, edit the lineup, title, credits, poster template, framing and subtitle tracks. Save changes and confirm distribution rights. Use **Price** for paid offers. A screening-only program can leave both prices blank.

For a published program, use **Copy player link** or **Copy embed code**. The player carries your poster and detail choices. A buyer can open the purchase separately if the page blocks a file or ZIP download. See [embedding on your site](embed-compatibility.md).

**Screening Links** captures the saved lineup, including opening and closing videos. A viewer uses one admission across that lineup. Publishing another edition, unpublishing and archiving preserve existing links and earlier purchases. Restore an archive to return it to the private library. Pause or revoke individual links to stop screening access. Keep the original media available.

For private screenings, a guest can return to the same browser and resume the last film until the link expires. The optional watermark follows the guest through the lineup. A shared link uses one code. A personal invitation uses its own code and shows the filmmaker progress for each film. Deleting progress ends that guest’s screening across devices.

**Analytics** separates starts for the whole program from starts for each title. Choose the edition and period before comparing reach, completion, watch time or retention. Full individual file responses and ZIP responses count separately, including repeated downloads. Partial transfers and header checks are excluded. Download counts start with 0.2.0. Older counts can’t be reconstructed. For links without invited emails, **Screening Links** counts one start per program screening and shows each film’s completion rate. Email invitations contribute to **Analytics** group reports after ten invited guests watch a title on a completed UTC day. See [screening reports](screening-link-analytics.md). [Release checks](release-evidence/v0.3.0.md)

**What a program includes.** A filmmaker can sell a double feature or shorts program through one embed. They choose the lineup, order, cover image, preview, and offers. A viewer can see what’s included, pay once, and watch every included title in that player.

## Creating a program

1. **Build the lineup.** Choose **Create program** in the Dashboard. Give the program a title, select at least two films from the filmmaker’s library, and arrange them with drag handles or accessible Move up and Move down buttons. Show each title, runtime, and the program’s total runtime. Save a draft at any point.
2. **Add an opening or closing video if desired.** Choose a film from the library or add a video through the existing rights confirmation and private R2 upload flow. Videos added through these slots belong to the program. Edit their on-screen title, replace their file, or remove them in the program editor. Publish the draft to update the offer for future viewers.
3. **Choose the artwork and preview.** Give the program its own thumbnail with the existing upload, crop, replace, and remove controls. Use the first film’s poster as a fallback. The filmmaker chooses one lineup item and a preview length, using the 0–180 second control and leaving at least one full second of that item unpreviewed. Default to 10 seconds of the first main film when its runtime permits. A zero-length preview opens the offers immediately. Enforce the limit on the server for the selected source. Browsing the lineup never starts another free excerpt.
4. **Set a paid offer if needed.** Enable rental, purchase, or both for public sales. Set the program’s own prices and rental duration. Show exactly which originals a purchase will include before the filmmaker publishes. Existing standalone film offers retain their own terms. The single filmmaker confirms they can offer the complete selection for each enabled use and receives the proceeds through their connected Stripe account.
5. **Preview and publish.** Present the program under **Programs** below **Films** on the Dashboard. Use the existing live preview and copy-embed controls so the filmmaker can check the lineup, artwork, offers, and framing before pasting one snippet on their site.

## What viewers see

| Moment | In the embed |
| --- | --- |
| Before payment | A program poster overlays the player. Below it, show the title, film count, total runtime, and a compact lineup. Keep each film’s title and runtime visible. Display the selected synopsis, credits, and filmmaker message beneath the title, with its thumbnail on the right when available. Mark opening and closing videos separately. |
| At the paywall | Offer an explicit action such as **Rent both films for $4 · 48 hours** or **Buy program · $8, includes ZIP**. Use the existing inline payment form, optional tip, and tax total. Keep the pay button reachable on a small screen. |
| After payment | Start at the opening video if supplied, continue in the chosen order, and finish with the closing video. Viewers can skip extras or choose any included film immediately. Use one player with **Previous title** and **Next title** controls. Keep the viewer’s caption language where available, remember it through titles without a matching track, and preserve an explicit Off selection. Track the current title and position so **Continue watching** and the program’s private recovery link return to the right place. The rental clock starts at payment and covers the whole program. |
| After purchase | Show **Download program (.zip)** with its approximate size. Each original is a separate file, numbered in screening order, including any opening and closing videos. Keep individual downloads available to buyers who need only one film or have an interrupted connection. |

Use the same black-and-white design as the film embed. On a wide site the lineup can sit beside the player. On mobile it sits beneath the offer or player. Each title’s selected details stay visible in screening order. A program and a standalone film from another filmmaker must work side by side on the same page.

## Build sequence and acceptance checks

| Stage | Work and completion check |
| --- | --- |
| 1. Program editor and publication | Store programs and ordered membership in Stream. Reference each existing film and its R2 original. Reuse the upload and thumbnail controls for extras and posters. Give programs a stable embed URL and a version for each published lineup. Verify keyboard and touch ordering, optional slots, artwork fallback, and a private preview before publication. |
| 2. Embed and preview | Render the lineup with one playback element and fetch the chosen film’s details on demand where useful. Exercise posters, subtitles, picture-in-picture, title switching, and the paywall on desktop, in Safari, and on iPhone. Check zero and timed previews, plus two independent embeds on the same page. |
| 3. Checkout, playback, and recovery | Reuse inline Stream checkout, Stripe Connect, and the existing tip and tax flow. At checkout, capture the program version, ordered film IDs and media revisions, recipient, price, and rental terms. On confirmed payment, issue access only to titles in that order. Track revenue once per program order and views against the film played. Verify one charge and one filmmaker transfer in the Store sandbox, including a payment retry, recovery on another device, rental expiry, and an unrelated embed that stays preview-only. |
| 4. Purchased ZIP | Authorize the buyer’s saved order and check availability of its original files before starting. Stream a ZIP64 archive from private R2 reads using an established streaming ZIP writer in store mode. This preserves each original and its embedded subtitles, bounds server memory, and avoids storing a second copy. Use safe, unique filenames and keep bucket URLs private. Test archives above 4 GB, duplicate titles, an interrupted transfer, a changed or missing original, and extraction on macOS and iPhone. Compare extracted bytes with each original. |
| 5. Release and explain | Rehearse edits and unpublishing. A paid order keeps the lineup and terms it purchased, as long as its original files are still available. Taking a program offline stops new sales. If a required source is withdrawn, pause affected new offers and identify the issue to its owner. Verify existing standalone receipts, previews and sales. |

The sandbox rehearsal uses two short films from one filmmaker, a second filmmaker’s standalone film on the same page, and distinct opening and closing clips. It exercises both rental and purchase, title navigation, caption preferences, recovery and ZIP extraction. Program-specific data and UI belong in Stream. Reuse shared platform components where their current behavior fits.

The [filmmaker FAQ](https://streamyourfilm.com/faq#programs) covers creating a program and gives a worked example of its card fees.

**Defaults.** Each program has one filmmaker, one replayable preview excerpt, and opening and closing videos included in the purchase ZIP. These choices keep one payee, one clear offer, and the same lineup for watching and downloading.
