# Mini player and adjustable embed height

[Stream roadmap](../ROADMAP.md) · Proposed for a future release · December 13, 2026

A filmmaker should be able to put just the film on a portfolio page and a full poster with credits on a festival page. Both embeds sell the same film or program. Choosing how one looks should never change the other.

## What the filmmaker would see

In **Embed this film** and **Embed this program**, add one **Layout** choice. Keep the current templates and [proposed poster designs](poster-designs.md) inside **Full**. A filmmaker can switch back from **Mini** without losing their selections.

For the new designs, the 27 × 40 proportions apply to the poster within **Full**. A height limit changes how much of the page is visible before scrolling. It leaves the poster shape and the video aspect ratio alone.

| Layout | Options shown | What gets copied |
| --- | --- | --- |
| Full, the default | Poster style, details to include, **Maximum height** set to **Auto** | The existing responsive iframe |
| Full with a limit | Choose **Custom** and enter a height in pixels | The same iframe with a ceiling. Extra details scroll inside the frame. |
| Mini | A video-sized preview with the title over the thumbnail | A responsive 16:9 iframe. No separate poster, credits or height control. |

Update the preview, **Copy player link**, **Copy embed code** and [oEmbed](embed-compatibility.md#paste-a-player-link) together. Keep a height cap specific to the HTML snippet. Say “These settings apply to this embed. Copy the code again to update it on your site.” A change needs no save, new publication or database record. Existing snippets and private screening links stay as they are.

## 1. Set a maximum height

Today [embedLayout](../src/film-embed.js) estimates 610 px, adds 48 px per populated detail and adds 60 px plus 96 px per program entry. A four-film program with two details gets a nominal height of **1,150 px**. A 480 px cap saves 670 px at full width. The proposed cap must still let viewers scroll through the entire lineup. The current snippet sets a minimum of 500 px or the estimated height minus 180 px, whichever is larger, up to the frame height. A smaller cap needs to override that minimum.

Start with the [website compatibility checks](embed-compatibility.md). If the builder creates its own frame from a URL, the filmmaker sets the height in that editor. Stream’s maximum height only travels with the HTML snippet.

1. Add a typed pixel value to the shared layout calculation. Try **360–1,200 px** for the first usability test, with 480 as the example. Keep **Auto** identical to today. Require a whole number within the range on client and server. Show an inline error and withhold copying on invalid input. Ignore malformed display parameters on a public request.
2. For a cap, set the iframe height attribute and CSS maximum to the smaller of the estimate and cap. Lower the existing minimum to at most that value too. Keep the original responsive ratio, so a narrow page can still use less space. A cap above the estimate changes nothing. Keep sizing in the snippet. A viewer URL can’t set the height of its host page.
3. Use one layout result for the [server builder](../src/setup-view.js), [dashboard updates](../public/setup-dashboard.js) and copied code. Carry the choices through the [dashboard query](../src/filmmaker-pages.js), no-script form and details-save return. Check the [workspace height override](../public/setup.css) against the pasted iframe at the same width. Label a constrained preview and offer an actual-size view if necessary.
4. Let the iframe document scroll vertically. During payment give scrolling to the existing checkout panel alone. Move focus and scroll to offers after the preview, then back to playback after purchase. Keep page scrolling available at both ends. No script on the filmmaker’s site or cross-origin resize messages are needed.

**Pass when** a long program and a short film work side by side, the cap wins over the old minimum, a taller cap adds no blank space, and people can reach the last credit, price, payment action and downloads with a keyboard or touch. Test a host that strips inline CSS. Keep explicit iframe dimensions and an accessible title as fallbacks.

## 2. Build Mini

[Vimeo On Demand](https://help.vimeo.com/hc/en-us/articles/24897783257745-How-to-embed-On-demand-videos) lets people see a trailer and rent or buy from the same page. Give Stream viewers that short path while keeping the page still. A 640 px wide player stays **360 px tall**. A 320 px wide one stays **180 px tall**.

| Moment | Inside the video rectangle |
| --- | --- |
| Before play | Thumbnail, title over a dark fade and one **Play preview** control. Without a still, use a plain dark background. Give long titles room to wrap and expose the complete title to assistive technology. |
| Preview | Fade the title out as playback starts. Bring it back on pause where it clears controls and captions. Keep the server-limited excerpt, subtitles, fullscreen and picture-in-picture. Respect reduced motion. |
| Preview ends | Over the still, show only the available offers, such as **Rent $5 · 48 hours** and **Buy $12 · Download**, plus **Replay preview**. At zero preview seconds open offers straight away. With a failed preview, offer retry and the available prices. |
| Choose an offer | Show the selected terms, any rental watermark notice, coupon and optional platform tip, including zero. Keep the choice local until **Continue**. Apply the coupon before the tip and reuse the existing order flow. |
| Checkout | Reuse the payment form and the [new-tab checkout](embed-compatibility.md#finish-the-same-order) that shipped in 0.3.1. Try the form in the overlay where it fits. Keep **Back**, the updated total, tax, errors and **Pay** reachable. A fully discounted order follows the existing free checkout. |
| Access | Show **Watch** or **Resume** after server confirmation. Keep expiry, recovery, private access links and eligible downloads in an accessible options panel. Returning viewers with valid access skip the offer. |

For programs, show the program title and its one selected preview. Put **In this program** on the offer so people can see what they’re buying. Show the current title and previous/next controls during playback. Keep the purchased edition, individual downloads and ZIP. Changing titles must never unlock more free previews.

### Use the existing player

- Add an allowlisted `layout=mini` to [embedLayout and iframeCode](../src/film-embed.js). Default missing or unfamiliar layouts to Full. In [the viewer route](../src/server.js) explicitly select the minimal program fields, since missing `show` can bring back the full lineup details. Keep pricing, permissions, file selection and preview duration server-controlled.
- Set a layout attribute in [renderPlayer](../src/player-page.js). Reuse [the template](../public/player.html), [playback events](../public/app.js), [program controls](../public/program-player.js) and [checkout](../public/checkout.js). Keep one video element and one set of forms. Hide inactive content from focus. Restore focus to the initiating control on Back. Count playback from existing events only.
- Use [CSS aspect-ratio](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/aspect-ratio) with automatic height and a 640 × 360 fallback. Fit the entire picture inside Stream’s current 16:9 stage, including vertical and 4:3 footage. Scope [poster rules](../public/poster.css) to Full. Check [short-height rules](../public/style.css) that currently hide the finished preview and tip guidance below 241 px.

### Make payment usable in a small space

Prototype this before polishing the artwork. A 320 × 180 frame can show one step at a time. Use a single vertical scroll area for the active step, with **Pay** in the flow when a fixed footer would obscure a field. Retain 16 px inputs, 44 px action targets and visible focus. Never scale down card fields or crop a bank prompt.

Keep contact, viewing location when required, billing address, card and verification in the existing [Stripe Elements integration](../public/payment.js). Preserve all required fields, the tax recalculation and the final amount before confirmation. Mount each Element once per active checkout. Avoid remounts on resize or keyboard changes. Preserve the separate zero-total flow in [viewer checkout](../src/viewer-checkout.js).

Today’s Full player already embeds Stripe’s card fields inside Stream. Mini makes the available space smaller. Stripe cautions that redirects can fail inside another iframe for both [Elements](https://docs.stripe.com/payments/accept-a-payment?payment-ui=elements&api-integration=checkout) and [embedded Checkout](https://docs.stripe.com/payments/accept-a-payment?payment-ui=checkout&ui=embedded-page). A child frame also has [limited visibility into a phone keyboard](https://developer.mozilla.org/en-US/docs/Web/API/VisualViewport). Use the [same bank verification and return tests](embed-compatibility.md#release-checks) for both layouts.

**Fallback.** Reuse the Full player’s [Open checkout in a new tab](embed-compatibility.md#finish-the-same-order) action and server checks. Keep it reachable before card entry, even if the frame blocks form submissions or the payment script fails. Verify the same order, coupon, tip and program edition after switching tabs.

## Release checks

| Test | Required result |
| --- | --- |
| [Setup browser checks](../scripts/check-setup-browser.js) | Compare generated and pasted frames at 320, 390 and 640 px. Switch layouts and caps with and without JavaScript in the builder. Preserve poster choices and two independent players on a third-party page. |
| [Viewer checkout checks](../scripts/check-viewer-checkout.js) | Add the three Mini sizes, capped Full and the unchanged default. Try timed and zero previews, rental only, purchase only, both, coupons including 100%, tip changes, tax address, decline, retry, recovery and a changed program. Verify one order, the correct payout and access, and no duplicate play events. |
| Actual sandbox and phones | On an HTTPS publisher origin, exercise Stripe sandbox fields, bank challenge, cancel, interrupted return and larger checkout. Verify the original frame unlocks. Repeat with storage blocked, an open keyboard, rotation and two embeds. Record real iOS Safari and Android Chrome results separately from browser doubles. |
| Accessibility | Test keyboard, VoiceOver and TalkBack, [320 px reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html), [200% text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) and [visible focus](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html). Every field and error must be readable without horizontal scrolling. Viewers can tab out. |

Release the height cap independently. Enable Mini in the builder after both film and program checkout pass. If a problem appears, stop offering new Mini snippets and render existing Mini URLs with a usable scrolling player at their original size. Recheck active orders and update the filmmaker FAQ with both layouts.
