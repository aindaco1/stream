import { sampleRetention } from './dashboard-chart.js';
import { rentalExample } from './cost-examples.js';
import { examplePath, exampleTitle } from './example-checkout.js';
import { workspacePage } from './workspace-page.js';
import { signUpPath } from './workspace-access.js';

const features = [
  ['embed', 'Posters &amp; credits', 'M4 3h16v18H4z M4 14l5-5 5 5 2-2 4 4 M8 18h8', 'M4 14l5-5 5 5 2-2 4 4H4z'],
  ['coupons', 'Coupons &amp; free rentals', 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M9 5v3m0 3v2m0 3v3', 'M3 5h6v14H3v-5a2 2 0 0 0 0-4z'],
  ['subtitles', 'Subtitles &amp; captions', 'M2 5h20v14H2z M10 10a3 3 0 1 0 0 4m8-4a3 3 0 1 0 0 4', 'M2 5h20v14H2z'],
  ['tv', 'AirPlay in Safari', 'M5 16H2V4h20v12h-3 M12 14l6 7H6z', 'M12 14l6 7H6z'],
  ['watermark', 'Visible watermarks', 'M12 2l8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5z M8 11l3 3 5-6', 'M12 2l8 3v6c0 5-3 8-8 11z'],
  ['vimeo', 'Vimeo import', 'M12 3v12m-5-5 5 5 5-5 M3 15v5h18v-5', 'M3 15h18v5H3z'],
  ['storage', 'Storage &amp; costs', 'M6 18a4.5 4.5 0 0 1 0-9 6 6 0 0 1 12 1 4 4 0 0 1 0 8z', 'M6 18a4.5 4.5 0 0 1-4.5-4.5H22a4 4 0 0 1-4 4.5z'],
  ['payouts', 'Getting paid', 'M2 8l10-5 10 5z M5 11v6m7-6v6m7-6v6 M3 20h18', 'M2 8l10-5 10 5z']
];

export function filmmakerHome(vimeoAvailable = false) {
  return workspacePage('Rent and sell independent films on your own site', null, `
    <section class="home-lead" aria-labelledby="home-title">
      <h1 id="home-title">Rent your film. <em>We take 0%<span>.</span></em></h1>
      <p><a href="/faq#embed">Embed your film</a> on your own site. Give people a preview, then let them rent the film or buy a download. You set the price.</p>
      <strong>How do we make money? <a href="/faq#tips">Tips.</a> That’s it.</strong>
      <div class="home-actions">
        <a class="primary-link" data-home-account href="${signUpPath}">Sign up for free</a>
        <a class="try-player" href="${examplePath}">
          <span>Try the player</span>
          <span class="stream-art" aria-hidden="true">
            <svg viewBox="0 0 640 440" fill="currentColor"><path d="M10 42 Q10 -6 53 18 L361 193 Q410 220 361 247 L53 422 Q10 446 10 398 Z"/></svg>
            <canvas width="1280" height="880" hidden></canvas>
          </span>
        </a>
        <button type="button" class="art-motion" aria-label="Pause animation" hidden>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2h3v12H3zM10 2h3v12h-3z"/></svg>
        </button>
      </div>
    </section>
    <section class="home-features" aria-label="What you can do with Stream">
      <article>
        <div class="home-sample">
          <div class="home-ticket">
            <div>
              <strong>Private screening</strong>
              <em>Market Street</em>
              <span>2 views in 7 days</span>
            </div>
            <svg aria-hidden="true" width="24" height="28" viewBox="0 0 24 28" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="2" y="11" width="20" height="15" rx="3"/><path d="M6 11V8a6 6 0 0 1 12 0v3"/><path class="keyhole" d="M12 17v4"/>
            </svg>
          </div>
        </div>
        <h2><a href="/faq#screening-links">Private screening links</a></h2>
        <p>Pick who can watch your film. Invite guests by email or share a link. Add a password or limit screenings.</p>
      </article>
      <article>
        <div class="home-sample">
          <div class="home-retention">
            <strong>Audience retention <span>Sample</span></strong>
            ${sampleRetention()}
          </div>
        </div>
        <h2><a href="/faq#dashboard-analytics">Audience analytics</a></h2>
        <p>See where people stop watching, what sells and which shorts they download from a program.</p>
      </article>
      <article>
        <div class="home-sample">
          ${rentalExample()}
        </div>
        <h2><a href="/faq#costs">0% commission</a></h2>
        <p>No monthly or listing fees. Platform tips are optional.</p>
      </article>
    </section>
    <section class="home-program" aria-labelledby="program-heading">
      <svg class="program-bill" viewBox="0 0 960 560" width="960" height="560" aria-hidden="true" focusable="false">
        <use href="/program.svg#short-one"/>
        <use href="/program.svg#short-three"/>
        <use href="/program.svg#short-two"/>
        <use href="/program.svg#admission"/>
      </svg>
      <div>
        <h2 id="program-heading"><a href="/faq#programs">Three shorts. One ticket.</a></h2>
        <p>Build a program of shorts or pair one with your feature. You set the rental period.</p>
        <dl class="program-prices" aria-label="Example program prices">
          <div><dt>48-hour rental</dt><dd>$5</dd></div>
          <div><dt>Download all three</dt><dd>$10</dd></div>
        </dl>
      </div>
    </section>
    <nav class="home-more" aria-label="More about Stream">
      ${features.map(([topic, label, icon, accent]) => `<a href="/faq#${topic}">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"><path class="accent" d="${accent}"/><path d="${icon}"/></svg>
        <span>${label}${topic === 'vimeo' && !vimeoAvailable ? '<small>Coming soon</small>' : ''}</span></a>`).join('')}
    </nav>
    <section class="home-rights" aria-label="Film ownership">
      <h2>You keep the rights.</h2>
      <p>Connect <a href="/faq#storage-pricing">your own storage</a> to Stream. You control your files. See <a href="/faq#request-pricing">what views might cost</a>.</p>
      <p>We never train AI on your films.</p>
    </section>
    <dialog class="home-demo" aria-label="Try the Stream player">
      <div class="demo-bar"><p>Try renting or buying the film. It’s free.</p>
        <form method="dialog"><button aria-label="Close player" autofocus>×</button></form>
      </div>
      <iframe title="Example Stream player for ${exampleTitle}" width="640" allow="fullscreen; picture-in-picture" allowfullscreen></iframe>
      <a href="https://www.loc.gov/item/00694408/">Watch the complete film at the Library of Congress</a>
    </dialog>`, { landing: true });
}
