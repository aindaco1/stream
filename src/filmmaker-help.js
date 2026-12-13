import { agreementFor } from './filmmaker-agreement.js';
import { payoutCountryOptions } from './payout-countries.js';

export function checkoutAvailability(territory) {
  if (!territory || territory === 'closed') return 'Viewer payments are paused. You can still open a filmmaker account.';
  if (territory === 'worldwide') return 'Viewers can pay wherever Stripe can process their payment.';
  if (territory === 'US-NM') return 'The paid pilot is open to viewers watching in New Mexico.';
  const labels = new Intl.DisplayNames('en', {type:'region'});
  const countries = territory.split(',').filter(code => /^[A-Z]{2}$/.test(code)).map(code => labels.of(code));
  return 'The paid pilot is open to viewers in ' + new Intl.ListFormat('en').format(countries) + '.';
}

export function renderFilmmakerFaq(mode = 'test', territory = '') {
  const live = mode === 'live';
  const agreementPath = agreementFor(mode).path;
  const countries = payoutCountryOptions.map(country => country.label).join(', ');
  return `<h1>FAQ</h1>
    <p class="faq-intro">You can send a rough cut to a few people or put a finished film on your site. You keep the rights and set the price. Viewers can watch the preview, pay and see the film without leaving the page.</p>
    <section id="getting-started"><h2>How do I get started?</h2>
      <p>The pilot is open to new filmmakers. On the Stream home page, choose <strong>Sign up</strong>, enter your email, read and accept the <a href="${agreementPath}">filmmaker agreement</a>, and complete the security check. Open the link we email you. That creates your account and takes you to Settings.</p>
      <p>${live ? checkoutAvailability(territory) + ' ' : ''}Whether you can connect Stripe depends on where you do business.</p>
      <p>Already have an account? Choose <strong>Sign in</strong> on the same page and use the email linked to your account. Sign-up and sign-in links work once and expire after 15 minutes. If yours expires, request a new one.</p>
      <p>Connect your storage in Settings, then add a film in the Dashboard. You can upload it and watch a private preview before connecting Stripe. ${live ? 'Cloudflare bills you if you go over the free storage or request allowances.' : 'The pilot uses test cards. Your Cloudflare account uses real storage.'}</p>
    </section>
    <section id="demo"><h2>Can I try checkout before I publish a film?</h2>
      <p>Yes. Play the ten-second preview of <em>A Trip Down Market Street</em> on the <a href="/">Stream homepage</a>. Choose rent or buy and enter the Stripe test card details shown in the player. Either way, you can watch the whole film for free. Choose Buy to try the download, too.</p>
    </section>
    <section id="storage"><h2>How do I connect my storage?</h2>
      <p>Open <strong>Settings → Storage</strong>. Sign in to Cloudflare or create an account and activate R2. Cloudflare calls the place you keep your films a bucket. Choose a private one or create one using Standard storage. In its settings, keep the public development URL disabled and custom domains disconnected. Copy the bucket's dashboard address into Stream. <a href="#storage-pricing">What will storage cost?</a></p>
      <p>Stream opens Cloudflare's token form for the account that owns your bucket. Choose <strong>Create an account token</strong> if you manage the account, or <strong>Create a user token</strong> if someone gave you access. Select <strong>Object Read &amp; Write</strong>, change the scope to <strong>Apply to specific buckets only</strong> and select just your film bucket. Paste the token value into Stream, or use your existing access key pair. Stream checks that the key works. Check in Cloudflare that it only grants access to the bucket you chose. <a href="https://developers.cloudflare.com/r2/api/tokens/">Cloudflare's R2 token guide</a></p>
      <h3>How do I keep track of what I owe?</h3>
      <p>Once you've connected your bucket, look for <strong>Automatic reporting</strong>. If you see <strong>Connect with Cloudflare</strong>, approve read-only access to the account that owns your bucket. Stream can then show storage usage and estimated storage costs. Choose <strong>Skip for now</strong> at either step to continue without it.</p>
      <p>For payment status, allowances and charges, open the reporting token link in Stream. Check the read permissions listed in the guide, create the token in Cloudflare and paste its value into Stream once. Choose <strong>Verify and connect</strong>. If you can't create an account token, ask your account administrator. Stream checks for updates every six hours.</p>
      <p>Choosing <strong>Disconnect reporting</strong> stops those checks and removes the reporting credentials from Stream. Your film bucket and upload key stay connected.</p>
      <h3>Why do I see a projected charge if I'm under 10 GB?</h3>
      <p>Storage, writes and reads have separate free allowances. Even if your films fit in the free storage, you can go over the limit for requests. We estimate what you'll owe if storage and requests across all your buckets stay at their current levels. The storage-only estimate leaves out requests. Check Cloudflare for actual charges, payment methods and budget alerts.</p>
      <h3>Can I change my key or switch buckets?</h3>
      <p>To change your key, choose <strong>Replace R2 key</strong> in Storage. Once Stream accepts the new key, you can revoke the old key in Cloudflare if nothing else uses it. Choose <strong>Use a different bucket</strong> for future uploads. Keep earlier buckets and their keys available for films already using them.</p>
    </section>
    <section id="payments"><h2>When can I start selling?</h2>
      <p>Connect Stripe and finish verification before you publish a paid film or program. ${live ? 'A viewer who completes checkout pays the displayed total. Stripe sends the film proceeds to your connected balance after fees are confirmed.' : 'In the pilot you can try checkout and transfers with test cards. No money reaches a bank account.'} <a href="#stripe-fees">What are the fees?</a> · <a href="#payouts">How do payouts work?</a> · <a href="#countries">Can I join from my country?</a></p>
      <p>In <strong>Settings → Payments</strong>, choose the new or existing account option. Enter identity and bank details directly on Stripe. Depending on your account, you can connect it or reuse verified details for a new one. Return to Stream and choose <strong>Check Stripe status</strong> to see whether anything is missing. <a href="https://docs.stripe.com/connect/hosted-onboarding">Stripe's onboarding guide</a></p>
      <p>To change accounts, choose <strong>Reset Stripe connection</strong> and confirm the account shown. New sales pause until you reconnect. Your Stripe account stays open, earlier payments stay with their original account, and viewers keep their purchases and unexpired rentals.</p>
    </section>
    <section id="countries"><h2>Which countries can filmmakers join from?</h2>
      <p>Choose the country where you do business. Stripe uses it to verify your identity and bank details. <a href="https://docs.stripe.com/connect/connect-cross-border-payouts">Stripe's supported regions</a></p>
      <section><h3>Countries available in the Stream pilot</h3><p>${countries}.</p></section>
    </section>
    <section id="embed"><h2>How do I put a film on my site?</h2>
      <ol><li>In <strong>Dashboard → Films</strong>, open your film, set an offer under <strong>Price</strong>, then publish from <strong>Details</strong>. For a double feature or a shorts lineup, open it under <strong>Programs</strong>.</li>
        <li>In <strong>Details</strong>, pick a poster template, Festival Broadside or Midnight Marquee. Fill in <strong>A film by</strong> to put the director's name above the title. Under <strong>Credits</strong>, enter the roles and names in billing order. The poster fits them across its width. For a program, you can also add a <strong>Curated by</strong> credit.</li>
        <li>Under <strong>Embed code</strong>, choose which details to show. You can use a different style and selection for each site. Check the live preview, then choose <strong>Copy embed code</strong>.</li>
        <li>In your website editor, add a <strong>Custom HTML</strong>, <strong>Embed</strong> or <strong>Code</strong> block where the player should go. Paste the whole snippet into that block and publish your page.</li>
        <li>Open the published page as a visitor. Play the preview and check the offers on your phone. If you see the code as text, switch the block to HTML. Your site must allow embedded players (iframes).</li></ol>
      <p>You can send the same code to a festival, a cinema or a publication for their own site. Add your film title and a short synopsis to the page itself so readers and search engines can identify it. Your film stays in your storage account. Each player handles its own checkout, even when several filmmakers share a page.</p>
    </section>
    <section id="payouts"><h2>Who owns my film and how do I get paid?</h2>
      <p>You keep your film rights and set the price. Confirm that you own the film or have permission to distribute it. Stream doesn't take a cut of your price. After fees, the money goes to your connected Stripe balance. If the viewer leaves a tip for Stream, it's part of the same payment.</p>
      <p>Film prices and Dashboard totals are in U.S. dollars. The money goes to your Stripe balance first. Stripe pays it out to your bank on a separate schedule. In live mode, eligible accounts can choose weekly bank deposits in their Stripe Dashboard. Cross-border fees depend on the destination, and currency conversion can cost extra. <a href="https://docs.stripe.com/payouts">Bank payout schedules</a> · <a href="https://stripe.com/connect/pricing#payouts">Stripe payout pricing</a></p>
    </section>
    <section id="costs"><h2>What does it cost?</h2>
      <p>Stream doesn't charge a subscription, listing fee or commission. You pay Stripe for processing and Cloudflare for usage above its free allowances. The optional tip starts at 10% of the film price. Viewers can change it or choose 0% to skip it.</p>
      <h3 id="stripe-fees">Stripe processing fees</h3>
      <p>Stripe's standard U.S. online rate is 2.9% + 30¢ for a domestic card. The fee applies to the full payment, including tax and tip. For a $0.99 rental with a U.S. card and no tax or tip, the estimated fee is $0.33, leaving $0.66 for the filmmaker. International cards and custom pricing can change the fee. <a href="https://stripe.com/pricing?locale=en-US">Stripe pricing</a></p>
      <p>When checkout uses Stripe Tax Basic, Stripe lists a fee of 0.5% per transaction where Stream's operator is registered to collect. Stream splits the actual fee between the film and the tip in proportion to their totals including tax. Viewers get access when payment clears. The Dashboard shows confirmed Stripe Tax fees after the operator reconciles Stripe's itemized fee report. The filmmaker transfer waits for confirmed fees, which can take several days. Eligible New Mexico orders use Stream's own calculation and skip the Stripe Tax Basic fee. Card processing still applies. <a href="https://stripe.com/tax/pricing">Stripe Tax pricing</a></p>
      <h3 id="storage-pricing">Cloudflare storage fees</h3>
      <p>R2 Standard includes 10 GB-month of storage per month across your Cloudflare account. That covers 10 GB kept for the entire month. Through December 2026, extra storage costs $0.015 per GB-month. New or restarted pay-as-you-go subscriptions pay $0.0185 from January 1, 2027. Existing subscriptions switch March 15, 2027. Say you keep 20 GB of films online all month. At the December rate, if you have the full allowance available, you'd pay about $0.15 for storage. R2 charges no internet egress fee for delivering your films. Infrequent Access has separate rates and no free allowance. <a href="https://developers.cloudflare.com/r2/pricing/">Cloudflare R2 pricing</a></p>
      <section><h3>Do uploads and views cost extra?</h3><p>Standard includes 1 million Class A requests (such as writes) and 10 million Class B requests (such as reads) per month. A single viewing can involve several reads. Over the free allowances, Cloudflare charges $4.50 per million Class A requests and $0.36 per million Class B requests. It rounds up to the next billing unit.</p></section>
    </section>
    <section id="tax"><h2>What tax will my viewers pay?</h2>
      <p>Viewers see their total before they pay. Any film tax is added to your price. Any tax on an optional tip is included in the tip amount they select. It all goes through as one payment.</p>
      <p>For eligible New Mexico orders, Stream uses the address where the viewer will watch to look up the local gross receipts tax rate. If the lookup cannot confirm a rate, checkout uses Stripe Tax with a viewing address. Elsewhere, Stripe Tax uses the viewer's billing address. <a href="https://www.srca.nm.gov/parts/title03/03.001.0004.html">New Mexico reporting locations</a></p>
      ${live ? `<p>Stream treats the film and optional tip as one marketplace order in New Mexico. Where Stream collects marketplace tax, the operator is responsible for reporting and remitting it. Filmmakers still handle their own income taxes. Checkout shows the amount due before the viewer pays. <a href="https://docs.stripe.com/tax/connect">Stripe Tax for marketplaces</a></p>` : `<p>The pilot treats Stream's operator as the marketplace provider and the tip as taxable at the film's rate in New Mexico. In our Albuquerque test, a 99¢ rental with a 10¢ tip came to $1.17. That included 8¢ tax on the film and 1¢ within the tip. This example reflects the sandbox policy.</p>
      <p>Older pilot orders used a checkout with tax turned off. For new orders using marketplace checkout, a test charge can show zero tax where no sandbox registration applies. For live sales, Stream's operator would need to arrange any required marketplace registrations, filing and remittance. Stripe Tax Basic calculates checkout tax. A sandbox registration creates no live registration. <a href="https://docs.stripe.com/tax/connect">Stripe Tax for marketplaces</a> · <a href="https://docs.stripe.com/tax/testing">Testing Stripe Tax</a></p>`}
    </section>
    <section><h2>What can I upload?</h2>
      <p>Upload a film you own or have permission to distribute. It can be an MP4, MOV or MKV file, up to 10 GB and four hours long. Stream reads H.264, H.265 (also called HEVC), AV1 and VP9 video.</p>
      <p>After you connect your private Cloudflare bucket, you can upload the film and its thumbnail right from Stream, or choose a film already in the bucket. The original stays in your account. For a thumbnail, use a JPEG, PNG or WebP up to 8 MB. We recommend 1920 × 1080 pixels.</p>
    </section>
    <section id="vimeo"><h2>Can I import my Vimeo library?</h2>
      <p>If your workspace has Vimeo import, choose <strong>Import from Vimeo → Connection</strong> and sign in to the Vimeo account that owns your videos and give Stream access. In <strong>Library</strong>, pick individual titles or use <strong>Select All</strong> for every eligible video, even the ones you can't see on this page. Choose <strong>Review selection</strong> to check the destination, estimated storage and any skipped titles.</p>
      <p>Confirm that you have distribution rights and start the import. You can close the tab. Come back to Library to see how far along the import is. Each film starts out private. If Vimeo only supplies a streaming copy, you can approve it for screenings and rentals. Sales with a download require the original file.</p>
      <p>Disconnect Vimeo under <strong>Connection</strong>. Files already imported stay in your bucket. If the connection is unavailable, use <strong>Add a film</strong> to upload your original directly.</p>
    </section>
    <section id="screening-links"><h2>How do I send a private screening?</h2>
      <p>Open a saved film or program on the Dashboard and choose <strong>Screening Links</strong>. You can share the full cut without publishing, setting a price or connecting Stripe. A program needs a title, two films and confirmation that you have the rights to share the lineup.</p>
      <p>Name the link and choose how long it lasts, from 1 to 365 days. Anyone with the link can open it unless you add a password or invite people by email. Invited viewers verify their address with a one-time code in the same browser. You can require both checks. You'll need to send the link yourself. Send the password separately.</p>
      <p>Set a total number of screenings, or a limit for each invited email. Leave the limit blank for unlimited screenings until the link expires. A screening counts when someone starts the film or program. Viewers can resume an unfinished screening in the same browser for up to 24 hours, while access lasts.</p>
      <p>Pause a link to stop viewing temporarily or revoke it permanently. Unpublishing or archiving the title keeps existing links active. A new cut needs a new link. A private link lets people watch without paying. There's no download button, but viewers can still record their screen.</p>
    </section>
    <section id="watermark"><h2>Can I watermark a rental screener?</h2>
      <p>In the <strong>Price</strong> tab for a film or program, turn on <strong>Rental screener watermark</strong>. The viewer sees a notice before renting. An eight-character rental code appears inside the picture for four seconds each minute. It moves around inside the frame so it's harder to crop out. Only the code appears on screen.</p>
      <p>If you find a copy, share the code and film title privately with <a href="mailto:info@dustwave.xyz">Stream support</a>. A super-admin can look up the rental and, for a unique match, check the email provided at checkout. The code identifies an order. People with access to the same rental see the same code.</p>
    </section>
    <section id="coupons"><h2>How do I offer a discount or a free screening?</h2>
      <p>In <a href="/setup/settings?section=coupons#coupons">Settings → Coupons</a>, choose a percentage or a US dollar amount. Apply it to all your titles or one film or program, for rentals, purchases or both. For a complimentary press screener, choose one title and <strong>Rentals only</strong>, then set <strong>Percent off</strong> to 100.</p>
      <p>In the player, viewers open <strong>Have a coupon?</strong> and enter one code before choosing Rent or Buy. Tips and tax use the discounted price. A partial discount must leave at least $0.50. At $0, the viewer completes checkout without a card and gets the full rental window or the purchase download.</p>
      <p>You can limit uses or set an expiry date, valid through the end of that day in UTC. An unfinished checkout temporarily reserves a use. Open a code in Settings to see uses and reservations, edit it or delete it. Changes apply to new checkouts.</p>
    </section>
    <section id="subtitles"><h2>Can viewers turn subtitles on?</h2>
      <p>Show the video controls and choose <strong>CC</strong> to pick a track or turn it off. The menu includes uploaded tracks, embedded text subtitles and supported DVD or Blu-ray picture subtitles.</p>
      <p>Open <strong>Details → SRT subtitles</strong> on a film or program. Upload one UTF-8 SRT file per track, up to 512 KiB each. For two English tracks, use <strong>en</strong> for both, label one <strong>English</strong> and the other <strong>English SDH</strong>, and choose <strong>Captions (SDH)</strong> for the version that includes sound cues.</p>
      <p>Use the arrows to change the order in the player. Choose <strong>Replace</strong> to upload a new file for a track. <strong>Save subtitles</strong> applies your changes to the film and any programs that include it.</p>
      <p>If you include that cut in a program, the same tracks go with it. Captions stop when the preview ends. The download only includes tracks already in the original file.</p>
    </section>
    <section id="tv"><h2>Can I watch a rental on my TV?</h2>
      <p>Open the rental in a browser on your phone or computer, on the same Wi-Fi network as your TV. In Safari, choose <strong>AirPlay</strong> in the video controls. In other browsers, look for <strong>Play on TV</strong>. The devices you see depend on your browser. If your AirPlay TV isn't listed, open <strong>Watch on another device</strong> and use your private rental link in Safari. For programs, use Previous title and Next title in the Stream player. Your caption language carries over to each title that offers it. You can keep watching until the original rental ends.</p>
      <h3>What should I export for TV viewing?</h3>
      <p>For the widest compatibility, export an <strong>MP4 with H.264 video and stereo AAC-LC audio</strong>. Use standard dynamic range (SDR), 8-bit color and up to 1080p at 24, 25 or 30 frames per second. Keep your film's original frame rate if it's one of those.</p>
      <p>You can also upload HEVC, AV1 or VP9. Stream prepares H.264 video for the rental, so the TV doesn't need to read your original file. When Stream converts a film, the viewing copy is up to 720p at 24 frames per second. Viewers who buy a download receive the original. Before a screening, try a rental on the intended TV and check the picture, sound and any captions.</p>
    </section>
    <section><h2>Can I keep watching in a floating window?</h2>
      <p>Start the film, then choose the picture-in-picture button on the video. It appears when your browser, device and the site hosting the player allow it.</p>
    </section>
    <section><h2>What's the difference between renting and buying?</h2>
      <p>A rental lets someone watch for the time you choose, from one hour to 30 days. Their time starts when they pay or complete a $0 checkout. Buying lets them watch and download the original file. You can offer either option or both. Sales are final.</p>
      <p>You can offer up to 180 seconds (3 minutes) for free. Leave at least one full second of the film after the preview. For a program, use the length of the video you chose for the preview. The usual default is 10 seconds. Choose zero to show the offers immediately.</p>
    </section>
    <section id="programs"><h2>How do I offer a double feature or a program of shorts?</h2>
      <p>Once you've saved two films, choose <strong>Create program</strong> in the Programs section of your Dashboard. Pick at least two of your films, put them in screening order, and add an opening or closing video if you like. Choose the program image, preview and price, then publish and copy its embed code. Opening and closing videos you upload for a program are managed in its editor.</p>
      <p>Viewers pay once in the player and can move between titles with Previous title and Next title. The player remembers their caption choice when a matching track is available. All the films in a rental expire at the same time. A purchase includes the original videos, in order, in a ZIP. After editing prices or the lineup, choose <strong>Publish changes</strong> to update the public embed. Earlier buyers keep their edition.</p>
    </section>
    <section><h2>Can a program save on card fees?</h2>
      <p>Yes, when the same viewer would otherwise pay for each film separately. Two separate $2 rentals cost about 72¢ in card fees at Stripe's standard U.S. domestic card rate. One $4 double feature costs about 42¢, leaving about 30¢ more for the filmmaker at the same price. This example assumes no tax or tip. Your actual fees depend on the payment and your pricing. <a href="https://stripe.com/pricing?locale=en-US">Stripe pricing</a></p>
    </section>
    <section><h2>Can someone save a rental?</h2>
      <p>Stream keeps your original in private storage and gives renters time-limited playback. A viewer can still record their screen, and some browser extensions can save the viewing copy during an authorized rental. For press or festival screenings, you can <a href="#watermark">add a traceable rental watermark</a>. Buying gives the viewer a download button for the original.</p>
    </section>
    <section><h2>How do I watch again or switch devices?</h2>
      <p>Save the private access link after checkout. Open it on your other device and keep it private. If email recovery is available, choose <strong>Restore access</strong> in the player and enter the email you used to pay. A rental ends at the same time on every device.</p>
    </section>
    <section id="dashboard-analytics"><h2>What do the numbers in my dashboard mean?</h2>
      <p>Open <strong>Analytics</strong> on a film or program. Choose the period, the type of viewing and the version you want to look at.</p>
      <p><strong>How far did people get?</strong> If the retention chart shows 60% at the five-minute mark, 60 out of every 100 measured plays reached that part of the film. We count starts, so someone who plays the film twice can count twice.</p>
      <p><strong>Why is there a dash?</strong> There may be too little data to show. For private screenings, we only show results for a cut or program title on days with at least ten verified recipients. We wait until each day ends in UTC.</p>
      <p>Overview shows totals for your films and programs since you started using Stream. The bars under <strong>Rentals</strong> and <strong>Purchases</strong> show each share of completed orders. <strong>Net per order</strong> divides net revenue by the number of completed rentals and purchases. A completed $0 order counts once and adds $0 to revenue.</p>
      <p><strong>Total watch time</strong> adds up timed plays of rented and purchased videos. Both watch time figures exclude free previews, private screening links and older plays with no timing data.</p>
      <p><strong>Avg. watch time</strong> divides that time by the number of timed plays. A dash means there are no timed plays yet. If someone watches a scene twice, we count that time twice. Pauses, buffering and skipped footage don't count. If they close the player before it sends an update, we may miss some of that time.</p>
      <p>Say someone rents a program and starts two shorts. That's one rental and two paid plays. A program purchase also counts as one sale. Each film shows its own plays, including those from programs. The program also shows plays across its lineup, including opening and closing videos. The Overview counts each play once. Older plays still count for each film. Stream began tracking which program a film was watched in when watch timing started.</p>
      <p>In program Analytics, <strong>Most watched</strong> ranks titles by measured starts. Choose <strong>Rentals and purchases</strong> to compare paid viewing across both offers. Previews and private screenings have separate reports. Select a title to see how many plays reached each scene. The last column shows how many starts reached at least 90% of the title and their share of all starts.</p>
      <p><strong>Downloads</strong> counts each time Stream sends a buyer the whole file. That includes repeats. Partial transfers don't count. A whole-program ZIP counts separately. Stream can only count downloads served since tracking began. When you look at private screenings, downloads refer to buyers of the latest published edition.</p>
      <p><strong>Revenue</strong> adds up the prices viewers paid for films and programs before fees or payment adjustments. Tips and tax are tracked separately. <strong>Net Revenue</strong> subtracts card fees, your share of confirmed Stripe Tax fees, and any payment adjustments recorded by Stripe. When an adjustment affects your earnings, the breakdown shows the calculation. <strong>Tax charged</strong> shows tax at the time of sale, including tax within a tip.</p>
      <p>When you earn revenue in the last 30 days, the chart shows gross revenue for today so far and the previous 29 days in UTC. It highlights the highest day first. Hover, tap or use the arrow keys to check another day. <strong>Top titles</strong> ranks up to three films or programs by their share of that period's revenue. Select a title to open its Analytics tab.</p>
      <p><strong>Stripe fees</strong> shows the card processing fees used to calculate net revenue. While we wait for Stripe to confirm a fee, we estimate 2.9% plus 30¢ on the full charge, including any tip and tax. We check for the final fee automatically. The info button shows how much is confirmed and how much is still estimated. <strong>Stripe Tax fees</strong> shows your share of the confirmed fee for calculating tax. Pending means Stream is waiting for fee confirmation.</p>
      <p>All Dashboard amounts are in U.S. dollars. ${live ? 'The Dashboard shows sales made through this workspace.' : 'The pilot shows test payments.'} For bank payouts and adjustments to disputed payments, check your Stripe Dashboard. <a href="#stripe-fees">More about Stripe fees</a> · <a href="#payouts">How payouts work</a></p>
    </section>
    <section><h2>How do I unpublish or archive a title?</h2>
      <p>In Details, <strong>Unpublish</strong> stops public previews and new sales. <strong>Archive</strong> also moves the title to the Archive below Programs. If you unpublish or archive a film, any published program that includes it goes offline too. Choose <strong>Restore</strong> to return an archived title to the library privately.</p>
      <p>You keep your reports. Viewers keep their purchases and any time left on a rental. Private screening links still work. Keep the original files in your bucket so playback keeps working. Publishing a new lineup preserves the edition earlier viewers paid for. To stop a private screening, pause or revoke its link in Screening Links.</p>
    </section>
    <section id="support"><h2>How do I get help or report a rights issue?</h2>
      <p>Email <a href="mailto:info@dustwave.xyz">Stream support</a>. Include the address of the page with the player and describe what happened. Keep sign-in links, private viewing links and payment details out of the message.</p>
      <p>Stream keeps your sign-in email, agreement acceptance and workspace settings so you can return to your films. It keeps order and access records to honor purchases and rentals and reconcile payments. Playback events supply dashboard totals such as plays and watch time. Stripe handles card details, Resend delivers private links, and Cloudflare checks the sign-in form. Read the <a href="/privacy">privacy policy</a> for details, including how to request your information or close your account.</p>
    </section>`;
}
