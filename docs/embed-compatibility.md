# Will Stream work on my site?

[Roadmap](../ROADMAP.md) · [Full and Mini layouts](embed-options.md) · [Stream 0.3.1](release-evidence/v0.3.1.md) · December 14, 2026

**Does your site ask for a URL or for HTML?** Open your published film or program, pick the poster and details, then choose **Copy player link** or **Copy embed code**. If your editor won’t accept either, link a still or the film title to the public player. That works even when the site blocks Stream from loading inside a page.

## Paste a player link

The [dashboard](../public/setup-dashboard.js) copies the public player URL with the selected details and poster. If browser clipboard access fails, the dashboard selects the text for you. Keep private screening invitations and purchase links out of public pages.

Published players advertise [JSON oEmbed discovery](https://oembed.com/) in the page head. A compatible editor can request the [viewer endpoint](../src/oembed.js) with `GET /oembed?url=<encoded-player-url>&format=json`. Use the player’s own origin. The video response includes the title, dimensions and responsive iframe. Optional positive integer `maxwidth` and `maxheight` limit the size. The service only reads the public catalog and never fetches a submitted URL. After unpublishing, a fresh lookup returns 404. An editor might still have an older copy cached.

Discovery doesn’t guarantee a working player. For example, [WordPress can sandbox an unfamiliar provider](https://developer.wordpress.org/reference/functions/wp_filter_oembed_result/). Check that a signed-out visitor can play a preview, see offers and finish checkout. Test the HTML block separately. Stream hasn’t been submitted to a provider directory.

## Social sharing

**Planned for films and programs.** A filmmaker should be able to paste the same public player link into a message, a post or a website. A compatible editor can embed the player. Other apps can show a card that opens the player.

**Keep [oEmbed discovery](https://oembed.com/#section4) as the default.** Each published player already includes a link in its HTML that tells editors where to fetch the embed code. Follow the [provider guidance](https://oembed.com/#section7.1) and skip registry submission unless we can reproduce a failure in a specific app and confirm it requires a listing. A listing won’t fix an editor that discovers the player but blocks playback.

### First release

1. **Keep the link working.** In local tests, adding `fbclid` or `utm_source` to either kind of player removed discovery and the fallback link. Strip only known campaign parameters before [validating the public URL](../src/oembed.js). Preserve the chosen poster and visible fields. Keep rejecting unknown parameters and private URLs.
2. **Show the filmmaker’s artwork.** Render [Open Graph](https://ogp.me/) and X card tags in the initial HTML. Use the title, visible synopsis and film or program thumbnail. Fall back to a title card. Aim for a 1200 × 630 image [under 600 KB](https://developers.facebook.com/documentation/business-messaging/whatsapp/link-previews). Include the thumbnail URL and actual dimensions in oEmbed, respecting requested size limits.
3. **Keep previews public only.** Review the [viewer crawler rules](../worker/viewer-basics.js). Allow preview clients to fetch public cards, artwork and discovery responses. Exclude screenings, sign-in, orders and private media. Check publication on each request. Unpublishing must stop new fetches, though other apps may retain cached copies.

**Check before release.** Use team-owned test titles. Compare a film and a program with and without campaign parameters. Try Facebook, LinkedIn, WhatsApp and Messages for cards, and Mastodon for oEmbed. Record card display, playback and sandbox checkout separately. Test private URLs only in local fixtures.

### Follow-ups

- **Optional teasers.** Test a short public clip in supported feeds and messages. Require the filmmaker’s permission, explain that people can save it and respect disabled previews. Keep payment and full playback in Stream.
- **Artwork to download.** Offer landscape, square and vertical images, then captioned clips. Include a description filmmakers can use when sharing a page on their own site.
- **Referral reports.** Compare visits, intentional preview starts, rentals and purchases by source or campaign in aggregate. Exclude automated fetches and show unknown sources separately.

## Why the bank step matters

An iframe is a window into another page. Depending on the site, a viewer might be looking through several of them.

```text
Filmmaker’s website
└─ Website builder’s HTML block     Some builders add this frame
   └─ Stream player                 Preview, offers and access
      └─ Stripe’s secure fields     Contact, billing and card information
```

The current player already works this way. [Stripe hosts the fields](../public/payment.js) and Stream asks it to redirect only when required. [New paid orders](../src/setup-store-core.js) use card checkout. A 100% coupon uses a separate embedded checkout. The [homepage example](../public/play-excerpt.js) simulates the transaction and never calls Stripe.

[Stripe’s warning](https://docs.stripe.com/payments/accept-a-payment?payment-ui=elements&api-integration=checkout) concerns payment methods that need to take someone to another page to finish. A routine card sale may stay entirely in the player. A bank can also ask a viewer to [verify the payment](https://docs.stripe.com/payments/3d-secure/authentication-flow) with a code or an app. Some challenges fit inside the page. Others need more room or a redirect. An outer frame can block navigation or leave the viewer in a different tab on return. A 320 × 180 Mini player gives the bank even less room.

## Finish the same order

**Open checkout in a new tab** is available before entering a card. Use it if the form doesn’t load, a card field is missing or the iframe is cramped. A viewer who has already opened the standalone player can use **Back to film** and reopen checkout if the form fails there. If payment might already be processing, use **Check payment** first.

The [player](../public/checkout.js) opens the viewer on a click. The address has a temporary `#checkout` marker. The new tab detaches its opener and offers a private channel via [postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage). The original player checks the exact origin, new window, title ID and program revision. It passes the order attempt and offer choices once, closes the inline form and checks settlement. The channel times out after 15 seconds. Card details, addresses and Stripe secrets stay out of the handoff. The publisher gets no credential. If the viewer hasn’t chosen a location yet, the new tab asks for it before creating an order.

The two tabs can use separate storage. [Server verification](../src/viewer-checkout.js) controls access. The original player checks automatically for a limited time, then viewers can use **Check payment**. Keep that tab open if storage is blocked. If the browser blocks [opening a tab](https://developer.mozilla.org/en-US/docs/Web/API/Window/open) or severs the connection, the original form stays available. A sandbox needs to permit pop-ups and let the new tab escape its restrictions for a normal top-level checkout. If the host forbids both forms and new tabs, use a public link outside the embed before starting checkout.

After a purchase, a viewer can open the private order beside the download button. That link uses the existing private access fragment with no opener or referrer. If new tabs are blocked, copy the link under **Save purchase link**. The same flow covers the program ZIP and individual files.

## WordPress and Stripe sandbox results

On December 13, 2026 we saved a public film and a two-film program in Custom HTML blocks on a private [WordPress Playground](https://wordpress.github.io/wordpress-playground/developers/local-development/wp-playground-cli/) installation. We opened the rendered pages signed out. WordPress 7.2 used PHP 8.3 and its Ipsum theme. The site and player ran on separate local origins. We used test media and Stripe’s real [sandbox bank challenge](https://docs.stripe.com/testing#regulatory-cards).

| What we tried | What happened |
| --- | --- |
| Custom HTML at 320, 390 and 1,280 px | The film and program fit in Chromium, Firefox and WebKit. The 390 px preview played through to the offers in all three engines. |
| Film rental and program purchase, Chromium | Both passed bank verification inline and in a new tab. The original player unlocked, played the full video and kept access after reload. |
| Firefox rental inline and WebKit program purchase in a new tab, 390 px | Both passed the bank challenge and restored playback. WebKit logged cross-origin warnings while loading the fields. We also reproduced those warnings with Stripe Elements alone. |
| Program downloads | An individual film and both films in the ZIP matched the source bytes in Chromium and WebKit. Rentals offered no download. |
| Failed challenge, retry, cancel and decline after successful authentication | Access stayed locked until payment succeeded. Retrying the failed challenge on the same order worked. Each of the nine paid test orders had one successful charge. We expired the unfinished sandbox sessions. |
| Narrow film embed | At 320 px, the theme left a 272 px column. The bank form needed 429 px inside a 375 px window. The new 500 px minimum gave it 445 px. Both actions fit at 320 and 390 px. Explicit smaller oEmbed limits still win. |

### Published HTTPS staging

We published the same two titles on separate, temporary HTTPS sites for WordPress and Stream. The tests used WordPress 7.2 with the Ipsum theme, an administrator saving the blocks and signed-out browsers opening the published pages. Only the sample pages and player were exposed. We took both sites down after testing.

**Use Custom HTML on WordPress.** Pasting a player URL into the regular Embed block worked differently over HTTPS. On localhost it stayed text. Over HTTPS WordPress discovered both titles, then [restricted the iframe](https://developer.wordpress.org/reference/functions/wp_filter_oembed_result/) to `allow-scripts`. The browser blocked the player module. Stream now shows the public player address in place of an inactive Play button. Copying that address into a new tab worked for the film in WebKit and the program in Firefox. Keep the site’s security settings in place.

| Custom HTML check | Result |
| --- | --- |
| Film and program at 320, 390 and 1,280 px | All 18 combinations fit in Chromium, Firefox and WebKit. |
| Inline rental in Chromium | The preview played to the offers. The bank challenge, full playback, reload and private link in a fresh session passed. |
| New-tab checkout with touch emulation | A Chromium Pixel 7 profile bought a program. A WebKit iPhone 13 profile rented a film. Both original players unlocked and recovered after reload. The individual download and both ZIP entries matched the source files. |
| Checkout tab closed | With payment polling blocked, Stripe CLI forwarded a signed sandbox webhook. We closed the payment tab and chose **Check payment** in the original player. Full playback and recovery passed. |
| Cancellation, decline and retry | Cancelling the challenge and declining the payment after authentication kept playback locked. Retrying a failed challenge on the same order worked. |
| Reconciliation | Stripe confirmed five authenticated payments with one successful charge each. A 100% coupon unlocked a rental with no charge. We expired three unfinished sessions, all unpaid. |

The first rental used API polling because the local webhook relay sent the wrong host. After correcting the relay, we confirmed signed events on the other five completed orders. These checks used a real Stripe sandbox. They don’t establish production webhook delivery, a handoff to a banking app, wallet support or physical phone compatibility.

## Check a published page

Use a dedicated HTTPS Stream sandbox with a test seller, a film and a program. Keep test keys, media and orders separate from live sales. Use the public player link from that sandbox. The homepage example only runs on Stream’s own site. Never paste a screening invitation, paid link or secret into a builder.

1. Save the block, reopen the editor to check the saved markup, then open the published test page signed out. Use one copy of each title per test page.
2. Run the [layout check](../scripts/check-published-embed.js) once per title. Replace the example addresses with the page URL and the exact link from **Copy player link**. The page must be reachable without a login. For protected staging pages, check manually after signing in.

```sh
npm run check:embed -- 'https://staging.example.org/film/' 'https://watch.example.org/embed/f-example?poster=broadside'
```

The check loads the page at 320, 390 and 1,280 px in Chromium, Firefox and WebKit. It checks for the first matching title, common sandbox restrictions in its parent frames, player startup and horizontal overflow. A nonzero exit means something needs review. It never starts playback, enters payment information or clicks Pay. The site may count page visits.

**Then try checkout.** Confirm test mode before entering any [Stripe test card](https://docs.stripe.com/testing). Try a rental inline and a purchase through **Open checkout in a new tab**. Fail the challenge once, retry, then approve it. Cancel another challenge and test a decline after verification. Check access in both tabs, reload the site, compare the downloads and verify charge counts in the sandbox. Repeat on an iPhone and an Android phone.

## What we reproduced locally

These were synthetic publisher pages with Stream’s real [iframe generator](../src/film-embed.js), player and test media. The checkout used [simulated Stripe fields](../scripts/check-viewer-checkout.js). No live charges or named website-builder accounts were involved.

| Test | Observed result | What to do |
| --- | --- | --- |
| 320 px column, film and four-title program, Chromium, Firefox and WebKit | The 0.3.0 snippet took 644 px when stripped. The new snippet fit at 320 px with and without its inline style. | Repaste the code for the new width and border attributes. |
| Same column, host CSS applied | Both fit at 320 px in all three engines. The host rule below fixed width. It leaves the original height attribute in place. | Set height separately. A small outer block can still add a second scrollbar. |
| Chromium, plain HTML, a URL in a site frame, and one extra frame permitting scripts, same-origin access, forms and downloads | Preview, simulated film purchase, paid playback and a byte-for-byte download passed in each case. | Prefer the simplest supported block. The extra frame alone didn’t break this flow. |
| Outer frame blocks forms | The preview and card fields appeared. Clicking **Pay** produced zero payment attempts. Stream now explains the block and focuses the new-tab option. | New-tab checkout passed for a film and program in Chromium, including a move before selecting a location. |
| Outer frame allows forms but blocks downloads | The browser blocked the file. Stream now says “Download requested.” Opening the purchase separately delivered the original without a second order. | Choose **Open your purchase in a new tab**. |
| Chromium, WebKit and Firefox with storage disabled and a nested sandbox blocking forms | Moved a film purchase to a new tab, preserved a 15% tip, unlocked the original player and verified the downloaded bytes. | Keep the original player open until it confirms payment. |
| Chromium, blocked pop-ups or payment script | Denied pop-ups left inline checkout available. With the script blocked inside the embed, the new tab completed the same zero-total rental. | Check host restrictions and offer a public link. |
| Publisher allows only its own frames, or an intermediate frame has an opaque origin | Chromium blocked the player before its code ran. | Put a public link outside the frame. The player can’t display its own rescue button if it never loads. |

If a site strips inline styles but permits theme CSS, give the block a class such as `stream-player` and apply this rule only to its iframe. The local test used these declarations on a single-player page.

```css
.stream-player iframe {
  display: block;
  box-sizing: border-box;
  max-width: 100%;
  border: 0;
}
```

## Website builders to check

The [published WordPress test](#published-https-staging) covers one theme and an administrator account. WordPress.com plans and other hosted editors still need testing. Record the editor, plan, theme and date. A private editor preview can behave differently from the signed-out page.

| Platform | First route to try | What could get in the way |
| --- | --- | --- |
| [WordPress.com](https://wordpress.com/support/wordpress-editor/blocks/custom-html-block/) | Custom HTML block on a [staging site](https://wordpress.com/support/how-to-create-a-staging-site/) | Iframes require a paid plan with hosting features activated. Check the saved page. The ordinary [Embed block](https://wordpress.com/support/wordpress-editor/blocks/embed-block/) recognizes supported services. |
| [Self-hosted WordPress](https://wordpress.org/documentation/article/custom-html/) | Custom HTML block | A role without permission to save unfiltered HTML can lose the iframe. Test the role the filmmaker actually uses and reopen the post after saving. |
| [Squarespace](https://support.squarespace.com/hc/en-us/articles/206543167-Add-custom-code-to-a-page-with-code-blocks) | Code block in HTML mode on a separate test page. Also try the URL in an Embed block. | Iframe code requires Core, Plus or Advanced on current plans. Check legacy plans separately. A URL in an [Embed block](https://support.squarespace.com/hc/en-us/articles/206543617-Embed-blocks) can require oEmbed support. |
| [Wix Editor](https://support.wix.com/en/article/wix-editor-html-code-on-mobile) and [Wix Studio](https://support.wix.com/en/article/studio-editor-adding-an-html-iframe-element) | On a separate test site, compare **Embed a site** with the public URL and **Embed HTML** with the snippet | Check the outer box on desktop and mobile. Look for cropping, a second scrollbar, blocked Pay and blocked downloads. |
| [Webflow](https://help.webflow.com/hc/en-us/articles/33961332238611-Custom-code-embed) | Code Embed element on the [Webflow staging subdomain](https://help.webflow.com/hc/en-us/articles/33961419650067-Webflow-staging-subdomain) | Publish only to the staging subdomain. Check plan access and theme sizing. |
| [Framer](https://www.framer.com/help/articles/how-to-add-an-iframe-or-embed-script/) and [Google Sites](https://support.google.com/sites/answer/90569) | Compare a URL with custom embed code | Inspect the generated frames and permissions. A URL-only block controls its own height. |
| [Adobe Portfolio](https://help.myportfolio.com/hc/en-us/articles/360036483773-Add-video-audio-and-embedded-content) | Embed module with the iframe code | Check whether it accepts Stream as a provider. If it rejects the code, link a still to the public player. |
| [Carrd](https://carrd.com/docs/building/embedding-custom-code) | Embed element with inline code | Requires Pro Standard or higher. Test publishing, mobile width and keyboard navigation. |
| [Shopify](https://www.shopify.com/legal/terms) | Hold paid integration for a separate review | Shopify’s terms require its checkout for sales associated with the online store. Confirm an approved approach before offering a sales integration or recommending an external checkout. |

Next, test WordPress.com. Squarespace, Wix and Webflow are deferred. For custom festival sites, check whether the publisher’s [frame policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-src) permits `https://watch.streamyourfilm.com`. Inspect all [ancestor frames](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors) and their [sandbox restrictions](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe). Keep protections on account and private pages intact.

## Release checks

- Run `npm run check:viewer-checkout` for [wrapper and payment regressions](../scripts/check-viewer-checkout.js), `npm run check:setup` for copy controls and `npm test` for discovery and access controls. Test two independent embeds, a film and a program, at 320, 390 and 640 px. Include keyboard-only operation, 200% text, captions, fullscreen, a blocked autoplay attempt, a long lineup and the on-screen keyboard.
- Test published HTTPS pages with real [Stripe sandbox authentication](https://docs.stripe.com/testing) on desktop, iPhone Safari and Android Chrome. Check a normal sale, challenge, cancellation, lost return, declined card, zero-total coupon and retry. Require one intended order, at most one charge and successful access from the original player. Test wallets separately against [domain registration requirements](https://docs.stripe.com/payments/payment-methods/pmd-registration?dashboard-or-api=dashboard). The iframe’s payment permission alone doesn’t establish wallet support.
- Block third-party storage and test [partitioned storage](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/State_Partitioning). Confirm that a separate tab can finish the same order without assuming it shares browser state with the embed. Test **Check payment**, reload, private link and email recovery. Verify actual files after a purchase. A rental must never offer the original.
- Publish results by workflow. Record preview, checkout, bank verification, playback, download and recovery separately as **passed**, **needs a workaround**, **blocked** or **untested**. Include the exact block, permissions, public test URL, plan, browser and date. Keep private links and payment details out of screenshots and logs.
