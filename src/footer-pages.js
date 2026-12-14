import { agreementFor } from './filmmaker-agreement.js';
import { comingSoon } from './coming-soon.js';
import { privacyPage } from './privacy-policy.js';
import { workspacePage } from './workspace-page.js';

const providers = `<article class="reference-content">
  <header><h1>Subprocessors</h1><p class="hint">Last updated December 13, 2026</p>
    <p>These are the services Dust Wave uses to run Stream. Some process information for us. Others, like a payment provider or a service you connect yourself, also handle information for their own purposes.</p></header>

  <section><h2>Cloudflare</h2>
    <p>Cloudflare hosts Stream, runs our database and prepares and delivers video. Its systems process account information, film files, screening invitations, orders, playback records and network requests. Turnstile checks browser and network signals for automated sign-ups and sign-ins.</p>
    <p>Filmmakers keep their originals in their own Cloudflare R2 accounts. When a filmmaker connects reporting, we also request storage and usage data and, if authorized, billing information.</p>
    <p><a href="https://www.cloudflare.com/privacypolicy/">Cloudflare privacy policy</a> · <a href="https://www.cloudflare.com/turnstile-privacy-policy/">Turnstile privacy notice</a></p></section>

  <section><h2>Resend</h2>
    <p>Resend delivers account confirmations, sign-in links, screening invitations and links to recover purchases and rentals. It receives the recipient’s email address and the message. A screening invitation can include a title, a private link, an expiration date and a password.</p>
    <p><a href="https://resend.com/legal/privacy-policy">Resend privacy policy</a></p></section>

  <section><h2>Stripe</h2>
    <p>Stripe verifies filmmakers, takes payments, calculates tax when applicable and handles transfers, payouts and disputes. That can involve the filmmaker’s identity and bank details, the viewer’s email, payment details and address, and the title, amount, tip and tax on an order.</p>
    <p>Stripe also uses information for its own purposes, including fraud prevention and meeting its legal obligations. <a href="https://stripe.com/privacy">Stripe privacy policy</a></p></section>

  <section><h2>Other services we contact</h2>
    <p><strong>University of New Mexico.</strong> For eligible New Mexico orders, Stream sends the street, city and ZIP code where the viewer will watch to the university’s <a href="https://grt.edacnm.org/">tax district lookup</a>. We leave the viewer’s name, email and film title out of that request.</p>
    <p><strong>Vimeo.</strong> Filmmakers can connect their account only where <a href="/faq#vimeo">Vimeo import</a> is available. Vimeo receives authorization, library and file requests so Stream can copy selected videos. Watching a film in Stream doesn’t require a Vimeo connection. <a href="https://vimeo.com/legal/privacy">Vimeo privacy policy</a></p></section>

  <section><h2>Where information goes</h2>
    <p>We run Stream from New Mexico. These services may process data in the United States and other countries where they operate. A filmmaker’s storage location doesn’t determine where every request, email or payment is processed.</p>
    <p>We update this list as the services we use change. For more about viewing records, retention and your rights, see our <a href="/privacy">privacy policy</a>. Questions about a provider? Email <a href="mailto:info@dustwave.xyz">info@dustwave.xyz</a>.</p></section>
</article>`;

// Footer URLs stay stable. Sign-up and receipts use the versioned agreement.
export function footerPage(path, mode, options = {}) {
  if (path === '/privacy') return privacyPage(options);
  const page = { reference:true, publicPath:path, ...options };
  if (path === '/coming-soon') return workspacePage('Coming Soon', null, comingSoon(), page);
  if (path === '/terms') return workspacePage('Filmmaker agreement', null, agreementFor(mode).render(), page);
  if (path === '/subprocessors') return workspacePage('Subprocessors', null, providers, page);
}
