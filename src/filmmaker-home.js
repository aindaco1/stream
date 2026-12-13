import { examplePath } from './example-checkout.js';
import { workspacePage } from './workspace-page.js';
import { signUpPath } from './workspace-access.js';

export function filmmakerHome() {
  return workspacePage('Rent and sell independent films on your own site', null, `
    <section class="home-lead" aria-labelledby="home-title">
      <div class="home-pitch">
        <h1 id="home-title">Rent your film <em>on your own site.</em></h1>
        <p>"Where can I watch your other films?" Next time someone asks you that after a screening, <em>send them to your own page.</em> With Stream's <a href="https://github.com/aindaco1/stream">open-source player</a>, they can <strong>play a preview, rent your film or buy a download</strong> right there.</p>
        <a class="primary-link" data-home-account href="${signUpPath}">Sign up for free</a>
      </div>
      <figure class="home-excerpt">
        <figcaption><strong>Try the player</strong> Ride down Market Street in 1906. Watch the ten-second preview, then use a <strong>Stripe test card</strong> to rent or buy the full film. No charge.</figcaption>
        <iframe src="${examplePath}" title="Example Stream player for A Trip Down Market Street" width="640" height="660" allow="payment; fullscreen; picture-in-picture" allowfullscreen></iframe>
        <a class="excerpt-source" href="https://www.loc.gov/item/00694408/">Watch the complete film at the Library of Congress</a>
      </figure>
    </section>
    <section class="home-notes" aria-label="Releasing a film with Stream">
      <div><h2>Start with one film.</h2>
        <p>Have a short that finished its festival run? Set a rental price and put the player on your site. A festival can put the same player on theirs. <strong>You keep the rights.</strong> We never train AI on your films.</p>
        <p>You keep the original in <a href="/faq#storage">your own Cloudflare storage</a>. We'll walk you through connecting it. You can try a private preview and connect Stripe when you're ready to sell.</p>
        <a href="/faq#embed">How to put a film on your site</a>
      </div>
      <div><h2>What happens to a $5 rental?</h2>
        <p><strong>Stream takes $0 of the film price.</strong> There's no subscription or listing fee. You get the $5 minus Stripe's fees. Cloudflare bills you separately if you go over your free storage or request allowances.</p>
        <p>Viewers can leave Stream a tip to help keep it running. They can also leave <em>zero</em>. Either way, your price stays the same.</p>
        <a href="/faq#costs">See fees and payout examples</a>
      </div>
    </section>
    <section class="home-notes" aria-label="Private screenings and audience">
      <div><h2>Share a cut before release.</h2>
        <p>Want a second opinion on a rough cut? Send a <a href="/faq#screening-links">private screening link</a>. You decide who can watch, how many times and for how long. You don't have to publish the film or set a price. The same goes for a whole program.</p>
      </div>
      <div><h2>How much of your film do people watch?</h2>
        <p>Is there a scene where people drop off? Check the <a href="/faq#dashboard-analytics">audience retention chart</a>. If you're showing a program of shorts, you can also see which films people watched and downloaded the most.</p>
      </div>
    </section>
    <section class="home-notes" aria-label="Screeners and screenings">
      <div><h2>Watermark a rental.</h2>
        <p>If you want to trace a copy back to a rental, turn on <a href="/faq#watermark">rental watermarking</a>. A small rental code changes position inside the picture and appears for <strong>four seconds each minute</strong>.</p>
        <p>The code doesn't show the renter's name or email. It stays off previews, purchases and downloads.</p>
      </div>
      <div><h2>Make it a double feature.</h2>
        <p>Pair an early short with your new feature, or put together a whole festival block. Set the screening order, add a filmed introduction and give the audience <strong>one ticket for the whole program</strong>.</p>
        <p>Viewers can move between titles. If the next film has captions in the same language, the player keeps them on. <a href="/faq#programs">Build a program of films</a>.</p>
      </div>
    </section>
    <section class="home-notes" aria-label="Watching at home">
      <div><h2>Watch on a TV.</h2>
        <p>Someone who rents on a laptop can open their <strong>private rental link</strong> on another device. In Safari, they can <a href="/faq#tv">send the film to an AirPlay TV</a> on the same Wi-Fi network.</p>
      </div>
      <div><h2>Let viewers choose the subtitles.</h2>
        <p>Upload a film directly or <a href="/faq#vimeo">import from Vimeo</a> where available. Add an SRT file or use the tracks already in your film. Viewers can open the <strong>captions menu</strong> to choose dialogue subtitles or captions with sound cues. <a href="/faq#subtitles">See supported subtitle tracks</a>.</p>
      </div>
    </section>`, { landing: true });
}
