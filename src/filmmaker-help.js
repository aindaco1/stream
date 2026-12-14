import { sampleRetention } from './dashboard-chart.js';
import { examplePath, exampleTitle } from './example-checkout.js';
import { checkoutExample, requestExamples, priceExamples, standardRate, storageExamples } from './cost-examples.js';
import { agreementFor } from './filmmaker-agreement.js';
import { payoutCountryOptions } from './payout-countries.js';

// Staged OAuth credentials and local fixtures both require explicit opt-in.
export function canImportVimeo(env) {
  return Boolean(env.STREAM_VIMEO_ENABLED === '1' && env.VIMEO_CLIENT_ID && env.VIMEO_CLIENT_SECRET);
}

export function checkoutAvailability(territory) {
  if (!territory || territory === 'closed') return 'Viewer payments are paused. You can still open a filmmaker account.';
  if (territory === 'worldwide') return 'Viewers can pay in U.S. dollars wherever Stripe accepts their card.';
  if (territory === 'US-NM') return 'You can sell to viewers watching in New Mexico.';
  const labels = new Intl.DisplayNames('en', {type:'region'});
  const countries = territory.split(',').filter(code => /^[A-Z]{2}$/.test(code)).map(code => labels.of(code));
  return 'You can sell to viewers in ' + new Intl.ListFormat('en').format(countries) + '.';
}

// Keep these examples in the same markup on the public FAQ and both dashboards.
function facts(label, rows) {
  return `<table class="faq-facts" aria-label="${label}"><tbody>${rows.map(([name, value]) =>
    `<tr><th scope="row">${name}</th><td>${value}</td></tr>`).join('')}</tbody></table>`;
}

function bars(caption, rows, maximum) {
  return `<figure class="faq-example faq-bars"><figcaption>${caption}</figcaption>
    <dl>${rows.map(([name, amount, unit]) => `<div><dt>${name}</dt><dd>
      <svg aria-hidden="true" viewBox="0 0 ${maximum} 8" preserveAspectRatio="none"><rect width="${amount}" height="8"/></svg>
      ${amount}${unit}</dd></div>`).join('')}</dl></figure>`;
}

export function renderFilmmakerFaq(mode = 'test', territory = '', vimeoAvailable = false) {
  const live = mode === 'live';
  const agreementPath = agreementFor(mode).path;
  const countries = payoutCountryOptions.map(({label}) => '<li>' + label + '</li>').join('');
  return `<h1>FAQ</h1>
    <p class="faq-intro">Share a rough cut privately or sell your film on your own site. You keep the rights and set the price.</p>
    <nav id="topics" class="faq-index" aria-label="FAQ topics">
      <a href="#what-is-stream">What is Stream?</a>
      <a href="#storage">Storage</a><a href="#payments">Payments</a><a href="#embed">Embedding</a>
      <a href="#costs">Costs</a><a href="#upload">Uploads</a><a href="#screening-links">Screening links</a>
      <a href="#watermark">Watermarks</a><a href="#coupons">Coupons</a><a href="#subtitles">Playback</a><a href="#programs">Programs</a>
      <a href="#dashboard-analytics">Analytics</a><a href="#support">Help</a>
    </nav>
    <section id="what-is-stream"><h2>What is Stream?</h2><div class="faq-answer">
      <p>Stream is a video player with a built-in checkout for independent filmmakers. We built it to keep costs low and give you control over your films, your data and your billing.</p>
      ${facts('How Stream works with Cloudflare and Stripe', [
        ['Stream', 'You decide who can watch and what to charge. Your dashboard shows how people watch your films and how much you’ve earned.'],
        ['Cloudflare R2', 'R2 is Cloudflare’s storage service. Your films stay in a private space called a bucket. You manage the account and pay Cloudflare directly.'],
        ['Stripe', 'Stripe processes payments and sends your earnings to your bank. You only need it if you want to rent or sell your films.']
      ])}
      <p>We don’t charge a platform fee or take a cut of your sales. Viewers can leave an <a href="#tips">optional platform tip</a> to support Stream. <a href="#costs">See what storage and payment processing cost.</a></p>
    </div></section>
    <section id="getting-started"><h2>How do I get started?</h2><div class="faq-answer">
      <ol class="faq-steps">
        <li><strong><a href="/admin/sign-up">Sign up for free</a>.</strong> Enter your email, accept the <a href="${agreementPath}">filmmaker agreement</a> and complete the security check. Open the link we email you.</li>
        <li><strong>Connect your storage.</strong> You’ll land in Settings. Choose a private Cloudflare R2 bucket. On Standard storage, Cloudflare bills you if you go over the <a href="#storage-pricing">free storage or request allowances</a>.</li>
        <li><strong>Add a film.</strong> Upload it from your Dashboard and watch a private preview. You can wait to connect Stripe until you’re ready to sell.</li>
      </ol>
      <p>Already have an account? <a href="/admin/sign-in">Sign in</a> with the same email. Both links work once and expire after 15 minutes. You can always request another.</p>
    </div></section>
    <section id="demo"><h2>Can I try checkout before I publish a film?</h2><div class="faq-answer">
      <div class="faq-demo">
        <a href="${examplePath}"><img src="/faq-player.png" alt="Open the demo player for ${exampleTitle}" width="640" height="630"></a>
        <div><p><a href="${examplePath}">Try the player</a> with <em>${exampleTitle}</em>. Watch the ten-second preview or go straight to <strong>Try renting or buying</strong>.</p>
          <p>It’s a demo, so both options unlock the whole film for free. Choose <strong>Buy</strong> to try the download too. You won’t need a card.</p></div>
      </div>
    </div></section>
    <section id="storage"><h2>How do I connect my storage?</h2><div class="faq-answer">
      <p>For now, Stream works only with Cloudflare R2. We plan to add other cloud storage providers and ways to use storage you run yourself.</p>
      <ol class="faq-steps">
        <li><strong>Settings → Storage.</strong> Sign in to Cloudflare or create an account and activate R2.</li>
        <li><strong>Choose a private bucket.</strong> That’s where your films live. You can create one with Standard storage. Leave the public development URL off and custom domains disconnected.</li>
        <li><strong>Paste the bucket’s dashboard address into Stream.</strong> We’ll open Cloudflare’s token form for the right account.</li>
      </ol>
      ${facts('Cloudflare upload key settings', [
        ['Token type', 'Choose <strong>Create an account token</strong> if you manage the account. Otherwise, choose <strong>Create a user token</strong>.'],
        ['Permissions', 'Object Read &amp; Write'],
        ['Scope', 'Apply to specific buckets only. Select just your film bucket.']
      ])}
      <p>Paste the token value into Stream or use an existing access key pair. Stream tests the key. Confirm the scope in Cloudflare. <a href="https://developers.cloudflare.com/r2/api/tokens/">R2 token guide</a></p>
      <h3>How do I keep track of what I owe?</h3>
      <p>Your upload key lets Stream read and write films. To see costs, set up <strong>Automatic reporting</strong> separately. Once connected, Stream checks every six hours. Choose <strong>Skip for now</strong> if you’d rather check Cloudflare yourself.</p>
      ${facts('Automatic reporting options', [
        ['Usage and estimates', 'If you see <strong>Connect with Cloudflare</strong>, approve read-only access to the account that owns your bucket. Otherwise, follow the token guide below.'],
        ['Billing and payment status', 'Open the reporting token link, check the listed read permissions and create the token. Paste it into Stream once and choose <strong>Verify and connect</strong>. Ask your account administrator if you need help.'],
        ['Disconnect reporting', 'Stops checks and removes reporting credentials. Your bucket and upload key stay connected.']
      ])}
      <h3>Why do I see a projected charge if I’m under 10 GB?</h3>
      <p>Storage, writes and reads have separate free allowances. The forecast uses current activity across all your buckets. The storage-only estimate leaves out requests.</p>
      <p><a href="#storage-pricing">Compare storage costs</a> · <a href="#request-pricing">Compare costs by view count</a>. Check Cloudflare for actual charges, payment methods and budget alerts.</p>
      <h3>Can I change my key or switch buckets?</h3>
      ${facts('Changing storage', [
        ['Replace R2 key', 'Once Stream accepts the new key, revoke the old one in Cloudflare if nothing else uses it.'],
        ['Use a different bucket', 'Changes where future uploads go. Keep earlier buckets and keys available for existing films.']
      ])}
    </div></section>
    <section id="payments"><h2>When can I start selling?</h2><div class="faq-answer">
      <p>Connect Stripe and finish verification before you publish a paid film or program. ${live ? checkoutAvailability(territory) : ''}</p>
      <ol class="faq-steps">
        <li>In <strong>Settings → Payments</strong>, choose a new or existing Stripe account.</li>
        <li>Give Stripe your identity and bank details directly. You may be able to reuse verified details for a new account.</li>
        <li>Back in Stream, choose <strong>Check Stripe status</strong> to see what’s missing.</li>
      </ol>
      <p>Switching accounts? Choose <strong>Reset Stripe connection</strong> and confirm the account. New sales pause until you reconnect. The old Stripe account stays open and keeps earlier payments. Viewers keep their purchases and unexpired rentals.</p>
      <p><a href="#stripe-fees">Fees</a> · <a href="#payouts">Payouts</a> · <a href="#countries">Countries</a> · <a href="https://docs.stripe.com/connect/hosted-onboarding">Stripe’s onboarding guide</a></p>
    </div></section>
    <section id="countries"><h2>Can I get paid in my country?</h2><div class="faq-answer">
      <p>You can apply to receive payouts in the countries below. In <strong>Settings → Payments</strong>, choose where your business is registered or, if you work on your own, where you do business. Stripe verifies your identity and bank details before approving payouts.</p>
      <ul class="payout-countries" role="list" aria-label="Countries available for Stripe setup">${countries}</ul>
      <p><a href="https://docs.stripe.com/connect/connect-cross-border-payouts">Stripe’s supported regions</a></p>
    </div></section>
    <section id="embed"><h2>How do I put a film on my site?</h2><div class="faq-answer">
      <ol class="faq-steps">
        <li><strong>Choose a title.</strong> On your Dashboard, open a film under <strong>Films</strong> or a lineup under <strong>Programs</strong>. Set your offer under <strong>Price</strong>.</li>
        <li><strong>Design the poster.</strong> In <strong>Details</strong>, pick Festival Broadside or Midnight Marquee. For a film, add the director under <strong>A film by</strong> and list credits in billing order. For a program, use <strong>Curated by</strong>. Check the preview and publish.</li>
        <li><strong>Choose what to show.</strong> Under <strong>Include in this embed</strong>, pick the details you want on this site. Choose <strong>Copy embed code</strong> for HTML or <strong>Copy player link</strong> if your editor asks for a URL. Only share the public player on your site.</li>
        <li><strong>Check the published page.</strong> Paste the code or link into your site, then publish your page. Try the preview and offers on your phone while signed out.</li>
      </ol>
      <p><strong>On WordPress?</strong> Paste the code into a <strong>Custom HTML</strong> block.</p>
      <p>Some editors turn a player link into an embed automatically. Here’s where to try it on four website builders:</p>
      <ul class="faq-flow" role="list" aria-label="Where to try your player">
        <li><strong>Wix</strong>Player link in Embed a Site</li>
        <li><strong>Squarespace</strong>Embed code in a Code block set to HTML</li>
        <li><strong>Webflow</strong>Embed code in Code Embed</li>
        <li><strong>Framer</strong>Player link in the Embed component</li>
      </ul>
      <p><strong>Blank or cut off?</strong> Try a fresh copy of the embed code and check the block height on mobile. If your site won’t run the player, link your poster to the public player instead. Add the title and a short synopsis so people can find it.</p>
      <p><strong>Checkout stuck?</strong> If someone’s already tried to pay, have them choose <strong>Check payment</strong> first. Otherwise, <strong>Open checkout in a new tab</strong> lets them finish the same order. Ask them to keep the original tab open so they can return to the film.</p>
      <p><strong>Download stalled?</strong> Buyers can open their purchase in a new tab and download it there. That link is private.</p>
    </div></section>
    <section id="payouts"><h2>Who owns my film and how do I get paid?</h2><div class="faq-answer">
      <p>You keep your film rights and set the price. Confirm you own the film or have permission to distribute it. Stream takes no cut.</p>
      <ol class="faq-flow" role="list" aria-label="How you get paid">
        <li><strong>Checkout</strong>Viewer pays once, including any tip</li>
        <li><strong>Stripe balance</strong>You get your share once fees are confirmed</li>
        <li><strong>Your bank</strong>Stripe sends your scheduled payout</li>
      </ol>
      <p>Prices and Dashboard totals are in U.S. dollars. Eligible accounts can choose weekly bank deposits in Stripe. Cross-border fees depend on the destination, and currency conversion can cost extra.</p>
      <p><a href="https://docs.stripe.com/payouts">Bank payout schedules</a> · <a href="https://stripe.com/connect/pricing#payouts">Stripe payout pricing</a></p>
    </div></section>
    <section id="costs"><h2>What does it cost?</h2><div class="faq-answer">
      <p id="tips">Stream takes <strong>0% of your sales</strong>. We don’t charge a subscription or listing fee. We only get paid when a viewer leaves a platform tip. The optional tip starts at 10% of the film price. Viewers can change it or choose 0% to skip it.</p>
      <h3 id="stripe-fees">How much do I keep?</h3>
      <p><strong>A platform tip doesn’t come out of your share.</strong> If someone tips us, we cover the extra card and tax calculation fees.</p>
      ${priceExamples()}
      ${facts('Fees on your share', [
        ['<a href="https://stripe.com/pricing?locale=en-US">U.S. cards</a>', '2.9% + 30¢ at the standard domestic rate, on the price plus sales tax. International cards and custom rates can cost more.'],
        ['<a href="https://stripe.com/tax/pricing">Stripe Tax Basic</a>', '0.5% per transaction where we’re registered to collect tax. You cover the film’s share. When Stream calculates tax directly, there’s no calculation fee.']
      ])}
      <p>Viewers can watch as soon as Stream confirms payment. Your transfer can take a few days while Stripe confirms fees. The Dashboard flags estimates. Check Stripe for bank payouts.</p>
      <h3 id="storage-pricing">What will I pay for storage?</h3>
      <p>Cloudflare R2 Standard includes 10 GB-month free across your account. That’s 10 GB stored all month. Extra storage costs $${standardRate} per GB-month for pay-as-you-go plans you start or restart from January 1, 2027. Existing pay-as-you-go plans switch to that rate on March 15, 2027.</p>
      ${storageExamples()}
      <p>R2 doesn’t charge by the gigabyte for video you send to viewers. Each play can still use <a href="#request-pricing">read requests</a>. Infrequent Access has separate rates and no free allowance. <a href="https://developers.cloudflare.com/r2/pricing/">Cloudflare R2 pricing</a></p>
      <h3 id="request-pricing">Do uploads and views cost extra?</h3>
      <p>Uploads use writes. Playback uses reads. R2 Standard only charges for requests above each free allowance.</p>
      ${requestExamples()}
    </div></section>
    <section id="tax"><h2>How much tax will my viewers pay?</h2><div class="faq-answer">
      <p>It depends on where they are. We add any sales tax to the rental or purchase price you set. Your viewers see the total before they pay.</p>
      ${checkoutExample()}
    </div></section>
    <section id="upload"><h2>What can I upload?</h2><div class="faq-answer">
      <p>Choose a film you own or have permission to distribute. Upload it through Stream or pick a file in your private Cloudflare bucket. The original stays in your account.</p>
      ${facts('Upload limits', [
        ['Film', 'MP4, MOV or MKV · Up to 10 GB and four hours'],
        ['Video', 'H.264, H.265 (HEVC), AV1 or VP9'],
        ['Thumbnail', 'JPEG, PNG or WebP · Up to 8 MB. We recommend 1920 × 1080 pixels.']
      ])}
    </div></section>
    <section id="vimeo"><h2>Can I import my Vimeo library?</h2><div class="faq-answer">
      ${!vimeoAvailable ? `<p><strong>Coming soon.</strong> For now, choose <strong>Add a film</strong> on your Dashboard and upload the original. Need a copy? <a href="https://help.vimeo.com/hc/en-us/articles/29641523095057-How-to-download-a-video-from-my-library">Download it from your Vimeo library</a>.</p>` :
      `<ol class="faq-steps">
        <li>Under <strong>Import from Vimeo → Connection</strong>, choose <strong>Connect Vimeo</strong>. Sign in with the account that owns your films and allow access.</li>
        <li>In <strong>Library</strong>, pick individual videos or use <strong>Select All</strong> for every eligible video. <strong>Review selection</strong> shows the destination, space needed and skipped videos.</li>
        <li>Confirm your rights and start the import. You can close the tab and check progress later in <strong>Library</strong>.</li>
      </ol>
      <p>Films start out private. You can approve a streaming copy for screenings and rentals. You’ll need the original to sell downloads. Disconnecting under <strong>Connection</strong> leaves imported files in your bucket.</p>
      <p>Can’t connect? <a href="https://help.vimeo.com/hc/en-us/articles/29641523095057-How-to-download-a-video-from-my-library">Download your original from Vimeo</a> and use <strong>Add a film</strong>.</p>`}
    </div></section>
    <section id="screening-links"><h2>How do I send someone a private screening link?</h2><div class="faq-answer">
      <p>Open a saved film or program and choose <strong>Screening Links</strong>. You can share the full cut without publishing, setting a price or connecting Stripe. For a program, add a title, include at least two films and confirm your rights.</p>
      <p>Name the link. You can add a password and a <a href="#watermark">watermark</a>. Then choose who gets in.</p>
      ${facts('Who can watch a screening', [
        ['Invited guests', '<strong>Invited emails</strong> accepts a pasted list. Press comma, space or Enter after each address. Choose <strong>Send invitations</strong>. Each guest gets their own link and any password by email. They can open it on any device while the link is active and they have screenings left.'],
        ['Anyone with the link', 'Leave <strong>Invited emails</strong> blank and choose <strong>Create screening link</strong>. Share the link and any password yourself.']
      ])}
      <p>Tell invited guests you’ll see <a href="#screening-progress">their viewing progress</a>. Ask them to keep the email private. A forwarded invitation lets someone else watch under their name and use up their screenings.</p>
      <p>Forgot the password? Find the screening under <strong>Shared links</strong> and choose <strong>Show password</strong>. You can copy it there. If the link is too old to show a password, create a new link and revoke the old one.</p>
      <h3>How do viewing limits work?</h3>
      ${facts('Screening limits', [
        ['Expiration', '30 days by default. Choose 1 to 365 days.'],
        ['Screenings', 'Set a limit for the whole link or per invited address. Leave it blank for unlimited screenings. Pressing Play counts once for the whole film or program.'],
        ['Resume', 'Guests can resume an unfinished screening in the same browser until the link expires. They’ll need to keep their site data. Resuming doesn’t use another screening. Stream checks the browser, so a copy of the cookie alone won’t work elsewhere.'],
        ['Another screening', 'Starting over after the film or program ends, switching browsers or clearing site data uses another screening.']
      ])}
      <p><strong>Pause</strong> stops access temporarily. <strong>Revoke</strong> ends it permanently. Unpublishing or archiving leaves links active. Make a new link for each new cut.</p>
      <p>A private link lets people watch without paying. There’s no download button, but people can record their screen.</p>
    </div></section>
    <section id="screening-progress"><h2>Can I see how much of my film someone watched?</h2><div class="faq-answer">
      <p>Yes, if you invite them by email. Everyone who watches with a personal invitation shares progress automatically. We tell guests what you’ll see before they press Play.</p>
      <h3>Personal invitation</h3>
      ${bars('Sample guest · Last watched May 8 · 2 screenings', [['Film one', 96, '%'], ['Film two', 52, '%'], ['Film three', 0, '%']], 100)}
      <p>Under <strong>Shared links</strong>, each bar shows how much your guest watched in their most complete screening. Resuming counts as the same screening. Skipped scenes don’t count.</p>
      <p>In this program, only the first film cleared the 90% mark we use to count a film as watched. Opening and closing videos don’t count.</p>
      ${facts('Guest activity', [
        ['Playback unconfirmed', 'Your guest pressed Play and got in, but the player hasn’t reported playback. That uses a screening. It won’t show up as a start unless the player reports it.'],
        ['No viewing activity', 'There’s no current record to show. Progress lasts up to 30 days or until access ends. Guests can delete it under <strong>Viewing privacy</strong>. That stops playback on their devices and leaves the screening count alone.']
      ])}
      <h3>Link without a guest list</h3>
      <p>You’ll only get group reports, even with a password. Each link has its own totals under <strong>Shared links</strong>.</p>
      <ol class="faq-flow" role="list" aria-label="What the screening totals count">
        <li><strong>Visits</strong>Link opened in a new browser session</li>
        <li><strong>Granted</strong>Stream let someone in</li>
        <li><strong>Starts</strong>Player reported playback</li>
      </ol>
      <p>A program counts as one start. You’ll also see average watch time and the share of starts that reached 90% of each film.</p>
    </div></section>
    <section id="watermark"><h2>Can I watermark a rental or a private screening?</h2><div class="faq-answer">
      <figure class="faq-watermark">
        <div aria-hidden="true"><img src="/market-street-still.webp" alt="" loading="lazy"><span>4K7M8W2P</span></div>
        <figcaption><strong>Sample watermark</strong> A short code appears for four seconds each minute. It changes position so it’s harder to crop out. Your viewer’s email stays off screen.</figcaption>
      </figure>
      ${facts('Where to turn on a watermark', [
        ['Rental', 'Under <strong>Price</strong>, enable <strong>Rental screener watermark</strong>. Viewers see a notice before renting. Send the title and code privately to <a href="mailto:info@dustwave.xyz">Stream support</a>. If it matches one rental, we can check the checkout email.'],
        ['Private screening', 'Enable <strong>Screening watermark</strong> when creating the link. Under <strong>Shared links</strong>, you’ll see a code beside each address. Without a guest list, everyone gets the same code under <strong>Access</strong>, even with a password.']
      ])}
      <p>A code can help trace a rental, invitation or link. It can’t tell you who made a copy.</p>
    </div></section>
    <section id="coupons"><h2>How do I offer a discount or a free screening?</h2><div class="faq-answer">
      <p>For a private cut, send a <a href="#screening-links">screening link</a>. For published work, open <a href="/setup/settings?section=coupons#coupons">Settings → Coupons</a>. Choose a percentage or dollar amount, one title or all titles, and rentals, purchases or both.</p>
      ${facts('Sample coupons on a $5 rental', [
        ['20% off', 'Your viewer pays $4 before any tax or tip. A partial discount must leave at least $0.50.'],
        ['Free press rental', 'Select one title, <strong>Rentals only</strong> and <strong>100% off</strong>. Your viewer checks out for $0 without a card and gets the full rental window.']
      ])}
      <p>Viewers enter one code under <strong>Have a coupon?</strong> before choosing Rent or Buy. Tips and tax use the discounted price. A free purchase still includes the download.</p>
      <p>Limit uses or set an expiration date. Codes work through the end of that day in UTC. Unfinished checkouts temporarily reserve uses. Open a code to check uses and reservations, edit it or delete it. Changes apply to new checkouts.</p>
    </div></section>
    <section id="subtitles"><h2>How do I add subtitles or captions to my film?</h2><div class="faq-answer">
      <p>Open <strong>Details → SRT subtitles</strong> on the film or its title in a program. Upload a UTF-8 SRT file up to 512 KiB. Choose <strong>Add track</strong> for another language or version.</p>
      ${facts('Two tracks in the same language', [
        ['English', '<code>en</code> · Subtitles for dialogue'],
        ['English SDH', '<code>en</code> · Choose <strong>Captions (SDH)</strong> for dialogue and sound cues']
      ])}
      <p>Reorder tracks with the arrows or use <strong>Replace</strong> for a correction. <strong>Save subtitles</strong> updates the film and every program using that cut.</p>
      <p>Check <strong>CC</strong> in the player. Viewers can turn captions off or choose your uploads, embedded text subtitles or supported DVD and Blu-ray picture subtitles. Captions stop with the preview. Downloads include only tracks in your original file.</p>
    </div></section>
    <section id="tv"><h2>Can people watch my film on a TV?</h2><div class="faq-answer">
      <p>Yes, if their browser and TV support it. For a rental, connect both devices to the same Wi-Fi network. Choose <strong>AirPlay</strong> in Safari or <strong>Play on TV</strong> in other supported browsers.</p>
      <p>Can’t find the AirPlay TV? Ask the viewer to choose <strong>Watch on another device</strong> and open their private rental link in Safari. Switching devices doesn’t extend a rental.</p>
      <h3>How should I export my film for TV?</h3>
      ${facts('Recommended TV export', [
        ['File and audio', 'MP4 · Stereo AAC-LC'],
        ['Picture', 'H.264 · Up to 1080p · 8-bit SDR'],
        ['Frame rate', '24, 25 or 30 frames per second. Keep the original rate if it’s one of these.']
      ])}
      <p>For HEVC, AV1 or VP9 uploads, Stream makes an H.264 rental copy up to 720p at 24 fps. Buyers download the original. Test the picture, sound and captions on the TV before your screening.</p>
    </div></section>
    <section id="picture-in-picture"><h2>Does my player support picture-in-picture?</h2><div class="faq-answer">
      <p>If the device, browser and site allow it, viewers can use the picture-in-picture button on the video or look in their browser’s playback controls.</p>
    </div></section>
    <section id="offers"><h2>Can I offer both rentals and downloads?</h2><div class="faq-answer">
      <p>Yes. Under <strong>Price</strong>, set either price or both, starting at $0.50 each. Leave a price blank to skip that offer. Sales are final.</p>
      ${facts('Viewing options', [
        ['Rental', 'You choose one hour to 30 days. The clock starts when they pay or complete a $0 checkout.'],
        ['Purchase', 'Buyers can watch and download your original file.']
      ])}
      <h3>How much of the film can I show for free?</h3>
      <dl class="faq-numbers"><div><dt>Show prices right away</dt><dd>0 sec</dd></div><div><dt>Default preview</dt><dd>10 sec</dd></div><div><dt>Maximum</dt><dd>180 seconds</dd></div></dl>
      <p>Leave at least one full second after the preview. For a program, use the length of the video you choose for the preview.</p>
    </div></section>
    <section id="programs"><h2>How do I offer a double feature or a program of shorts?</h2><div class="faq-answer">
      <p>Save at least two films, then go to <strong>Dashboard → Programs → Create program</strong>. Put the films in screening order. Add an opening or closing video if you like.</p>
      <ol class="faq-flow" role="list" aria-label="Example double feature">
        <li><strong>Opening</strong>Optional introduction</li>
        <li><strong>Film one</strong>Main feature</li>
        <li><strong>Film two</strong>Companion short</li>
        <li><strong>Closing</strong>Optional credits</li>
      </ol>
      <p>Pick a poster, preview and price. Publish and <a href="#embed">copy the embed code</a>. Viewers pay once. They can choose <strong>Previous title</strong> or <strong>Next title</strong>. Their caption choice carries over when available.</p>
      ${facts('Program access', [
        ['Rentals', 'All films expire together.'],
        ['Purchases', 'Buyers can download individual films or a ZIP of the originals in screening order.'],
        ['New lineup or price', 'Choose <strong>Publish changes</strong> to update the player. Earlier buyers keep their edition.']
      ])}
    </div></section>
    <section id="double-feature"><h2>Would I pay less in card fees for a double feature?</h2><div class="faq-answer">
      ${bars('Estimated U.S. card fees on $4 in sales', [['Two $2 rentals', 72, '¢'], ['One $4 rental', 42, '¢']], 72)}
      <p><strong>You keep about 30¢ more</strong> if someone would have rented both films separately. You pay the fixed fee once. This example uses <a href="https://stripe.com/pricing?locale=en-US">Stripe’s standard U.S. rate</a> before tax or tips. Actual fees vary.</p>
    </div></section>
    <section id="rental-protection"><h2>Can someone download my film if they rent it?</h2><div class="faq-answer">
      <p>Only buyers get a download button for the original. We don't use DRM. We encrypt the viewing copy and check the rental as it plays. Someone can still record their screen, and some browser extensions may be able to save that copy during a rental.</p>
      <p>The best way to protect a rental on Stream is to <a href="#watermark">turn on the rental watermark</a>. It can discourage sharing and help you trace a copy if the code stays visible.</p>
    </div></section>
    <section id="restore-access"><h2>What if someone loses their rental or purchase link?</h2><div class="faq-answer">
      <p>Send them back to your player. If they see <strong>Restore access</strong>, have them enter the email they used at checkout. If they still have access, we’ll email a link that works once within 15 minutes.</p>
      ${facts('Where viewers can copy their private access link', [
        ['Rental', 'Watch on another device · Same end time on every device'],
        ['Purchase', 'Save purchase link']
      ])}
      <p>Ask them to keep their private access link to themselves.</p>
    </div></section>
    <section id="dashboard-analytics"><h2>What do the numbers on my Dashboard mean?</h2><div class="faq-answer">
      <p><strong>Overview</strong> covers all your films and programs since you started. For one title, open <strong>Analytics</strong> and choose a period, cut and screening type.</p>
      <h3>How far did people get?</h3>
      <figure class="faq-example faq-chart"><figcaption>Sample audience retention</figcaption>
        ${sampleRetention(20)}
        <p>At 5:00, 60 out of 100 measured starts reached that part of the film. Tap a bar or use the arrow keys to check another moment.</p>
      </figure>
      <p>Two plays by one person count twice. A blocked or missed update can lower play counts and watch time. Sales and downloads are counted separately.</p>
      ${facts('When private screenings appear in reports', [
        ['Shared link', 'Totals appear as people watch. Retention needs ten starts for that title in the selected period.'],
        ['Personal invitations', 'Group reports include a title after a UTC day ends if at least ten invited guests watched it that day. See <a href="#screening-progress">individual progress</a> under Screening Links.']
      ])}
      <h3>How much time did people spend watching?</h3>
      ${facts('Watch time for rentals and purchases', [
        ['Total watch time', 'Time spent watching rentals and purchases. Replays count. Pauses, buffering and skipped footage don’t.'],
        ['Avg. watch time', 'Total watch time divided by timed plays. A dash means there aren’t any yet.']
      ])}
      <p>Both leave out previews, private screenings and older plays without timing data.</p>
      <h3>Why do I see more plays than rentals?</h3>
      <dl class="faq-numbers"><div><dt>Program rental</dt><dd>1</dd></div><div><dt>Shorts started</dt><dd>2</dd></div><div><dt>Paid plays</dt><dd>2</dd></div></dl>
      <p>A whole program is one order. Each short gets a play in both film and program reports. Overview counts each play once. Programs also count opening and closing videos. Older plays still count for each film, but we only know the program for plays since we started measuring watch time.</p>
      <h3>Which films in my program did people watch or download?</h3>
      ${facts('Program analytics', [
        ['Most watched', 'Ranks films by starts. Select <strong>Rentals and purchases</strong> for paid plays. Previews and private screenings have separate reports.'],
        ['Completion', 'Count and share of starts that reached at least 90% of the film. Select a title to see where viewers stopped.'],
        ['Downloads', 'Every complete file sent to a buyer since tracking began, including repeats. Partial transfers don’t count. ZIPs count separately. In private screening reports these are still buyer downloads for the latest published edition.']
      ])}
      <h3>How much did I make?</h3>
      ${facts('Dashboard earnings in U.S. dollars', [
        ['Revenue', 'What viewers paid for your titles before fees or adjustments. Tips and tax are separate.'],
        ['Net revenue', 'Revenue minus card fees and your share of confirmed Stripe Tax fees, with payment adjustments applied. Check the breakdown for the math.'],
        ['Net per order', 'Net revenue divided by completed orders. A $0 order counts once and adds $0.'],
        ['Rentals and purchases', 'The bars show each offer’s share of completed orders.'],
        ['Tax charged', 'Tax at checkout, including any tax within a tip.']
      ])}
      <p>When you have sales, the gross revenue chart highlights your best day across today and the previous 29 days in UTC. Hover, tap or use the arrow keys to check another day. <strong>Top titles</strong> ranks up to three by revenue share. Select one to open Analytics.</p>
      <h3>Why are some fees still estimates?</h3>
      <p>We estimate card fees at 2.9% plus 30¢ on your price and its sales tax until Stripe confirms them. Stream covers the added fees on platform tips. Open the info button beside <strong>Stripe fees</strong> for the split.</p>
      <p><strong>Stripe Tax fees</strong> shows your confirmed share. <strong>Pending</strong> means we’re waiting for confirmation. We check automatically. All amounts are in U.S. dollars. Check Stripe for bank payouts and dispute adjustments.</p>
      <p><a href="#stripe-fees">More about fees</a> · <a href="#payouts">How payouts work</a></p>
    </div></section>
    <section id="archive"><h2>How do I unpublish or archive a title?</h2><div class="faq-answer">
      ${facts('Actions in Details', [
        ['Unpublish', 'Stops public previews and new sales.'],
        ['Archive', 'Also moves the title to the Archive below Programs.'],
        ['Restore', 'Returns an archived title to your library privately.']
      ])}
      <p>Unpublishing or archiving a film also takes any published program containing it offline. You keep your reports. Leave the originals in your bucket so buyers and current renters can keep watching.</p>
      <p>Private links stay active. Pause or revoke them under <strong>Screening Links</strong>.</p>
    </div></section>
    <section id="support"><h2>How do I get help or report a rights issue?</h2><div class="faq-answer">
      <p>Email <a href="mailto:info@dustwave.xyz">Stream support</a> with the address of the page that has the player and what happened. Leave out sign-in links, private viewing links and payment details.</p>
      <h3>What if I need a copy of my information or want to close my account?</h3>
      <p>Our <a href="/privacy">privacy policy</a> explains how to do both.</p>
      ${facts('Who handles what', [
        ['Stream', 'Sign-in email, agreement and settings for your account. Order and access records for payments and playback. Viewing data for Dashboard reports.'],
        ['Stripe', 'Card details and payments'],
        ['Resend', 'Private email links'],
        ['Cloudflare', 'Sign-in checks and film storage']
      ])}
      <p><a href="/subprocessors">See the full provider list</a> · <a href="#topics">Back to top</a></p>
    </div></section>`;
}
