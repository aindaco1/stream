import { renderAgreementV2 } from './filmmaker-agreement-v2.js';
import { renderOriginalAgreement } from './filmmaker-agreement-v1.js';

// Signups use only the current edition for the payment mode. Old receipts
// still point to exactly the text that was shown when the account was opened.
function edition(version, mode, render = renderFilmmakerAgreement) {
  return { version, path: '/setup/agreement/' + version, render: () => render(mode) };
}

const current = {
  live: edition('filmmaker-v3', 'live'),
  test: edition('filmmaker-test-v3', 'test')
};
const editions = [
  ...Object.values(current),
  edition('filmmaker-v2', 'live', renderAgreementV2),
  edition('filmmaker-test-v2', 'test', renderAgreementV2),
  edition('pilot-live-v1', 'live', renderOriginalAgreement),
  edition('pilot-v1', 'test', renderOriginalAgreement)
];

export const { version: agreementVersion, path: agreementPath } = current.test;

export function agreementFor(mode) {
  if (!Object.hasOwn(current, mode)) throw new Error('Unknown agreement edition.');
  return current[mode];
}

export function agreementForPath(path) {
  return editions.find(item => item.path === path);
}

export function renderFilmmakerAgreement(mode = 'test') {
  const live = mode === 'live';
  return `<article class="filmmaker-agreement reference-content">
    <header><h1>Filmmaker agreement</h1><p class="hint">Version 3 · December 13, 2026${live ? '' : ' · Test payments'}</p>
      <p>These are the terms for using Stream as a filmmaker. When you open an account, you agree to them with Dust Wave, which runs Stream from New Mexico. You must be able to enter into this agreement. If you’re signing up for a company or a team, you confirm you have permission to act for them.</p></header>

    <section><h2>Your film stays yours</h2>
      <p>You and your collaborators keep your rights. Stream takes no ownership, distribution rights, exclusivity or royalties. You decide who gets a screening link, where to put the player and what you’ll charge. You can distribute your film elsewhere at any time.</p>
      <p>We never train AI on your films or give others permission to use them for training.</p></section>

    <section><h2>What you let us do</h2>
      <p>You give Stream and the providers we work with limited, nonexclusive permission to copy, process and deliver your work so we can carry out your instructions. That includes the film, captions, artwork, program lineup and details you supply.</p>
      <p>A private upload lets you preview your work. Creating a screening link lets people who meet the conditions you set watch that cut. Publishing lets anyone who finds the player see its public details, preview and offers. Anyone can share a public embed.</p>
      <p>A rental lets a viewer stream for the period you set, starting at payment. A purchase lets a buyer keep a copy of the original file. Neither gives the viewer the right to redistribute your work or screen it publicly unless you grant that permission.</p>
      <p>Our permission ends when we no longer need it to provide the access you’ve offered, including orders placed before you took a title offline.</p></section>

    <section><h2>Before you share</h2>
      <p>Make sure you have the rights and releases you need for every film, including music, performances, footage and artwork. Check that your rights cover the audience, countries, dates and types of access you offer. Only connect accounts and import files you’re authorized to use.</p>
      <p>Describe the film, rental period, downloads and any limits accurately. Your files live in the Cloudflare account you connect. You’re responsible for that account, its permissions and any storage or request charges.</p></section>

    <section><h2>Screenings and viewer information</h2>
      <p>Only invite people you have a legitimate reason to contact. Tell guests up front that a personal invitation shares viewing progress with you. Anyone using a forwarded invitation can appear under the original guest’s email. A watermark helps trace an invitation or rental, but it can’t prove who watched or copied a film.</p>
      <p>Use viewer information, including an invited viewer’s screening progress, only to provide the viewing experience you offered unless the viewer separately agrees to another use. Keep it private. Don’t identify people from group reports, add guests to a mailing list without permission, or use viewing activity to pressure or harass anyone.</p>
      <p>You’re responsible for how you use this information and for any notices or permissions your use requires. See our <a href="/privacy">privacy policy</a> and <a href="/subprocessors">list of service providers</a>.</p></section>

    <section><h2>Payments and fees</h2>
      ${live ? `<p>You set prices in U.S. dollars. Connect Stripe and complete its verification before publishing a paid offer. Viewers who complete a paid checkout are charged real money. Check your prices and coupons before you share the player.</p>
      <p>Stream takes no cut of your price. You receive the proceeds in your connected Stripe account after card fees, your share of any Stripe Tax fees and payment adjustments. If a viewer leaves Stream an optional platform tip, we cover the extra card and tax calculation fees on that tip.</p>
      <p>Transfers can take several days while Stripe confirms fees. Your bank payout follows your Stripe schedule. A refund or payment dispute can delay, reduce or reverse a transfer. Contact us if you see a problem with an order.</p>
      <p>Stream handles marketplace transaction tax where it’s responsible for collection. You remain responsible for your income taxes and any other tax obligations that apply to your business.</p>` :
      '<p>This workspace uses Stripe test payments. No real money moves to you or Stream. Cloudflare can still bill you for storage and usage.</p>'}
      <p>See <a href="/faq#costs">what it costs</a> and <a href="/faq#tax">how tax works</a>.</p></section>

    <section><h2>Keeping Stream safe</h2>
      <p>Protect your sign-in links, email account and storage credentials. Tell us right away if you think someone else has access. Your use of connected services is also subject to their terms.</p>
      <p>Don’t use Stream to break the law, infringe anyone’s rights, impersonate someone, send spam, distribute malicious files or mislead people about a sale. Don’t bypass access controls, collect other people’s private data or disrupt playback or payments.</p>
      <p>We may limit access, remove an offer or suspend or close an account to address misuse, repeated infringement, a rights complaint, a security risk or a legal requirement.</p></section>

    <section><h2>Taking a film offline</h2>
      <p>Unpublishing ends new sales and public previews. Revoke private screening links separately. Keep the files and your storage connection available for people who already bought a download or have time left on a rental. You can’t recall copies people have saved.</p>
      <p>To close your account, contact us so we can address any outstanding orders or transfers. Your Stripe and Cloudflare accounts stay open unless you close them separately. Obligations for existing orders, payments and the privacy of viewer information continue after closure.</p></section>

    <section><h2>If something goes wrong</h2>
      <p>Service can be interrupted, and features can change. We can’t guarantee uninterrupted playback or prevent someone from recording a film. Keep a backup outside Stream and check playback before an important screening.</p>
      <p>For help, to report a rights violation or to ask us to review a restriction, email <a href="mailto:info@dustwave.xyz">info@dustwave.xyz</a>. Include the title, public player address if available and what happened. For a rights complaint, identify the work and your connection to it. Leave out passwords, private links and payment details.</p></section>

    <section><h2>Changes to this agreement</h2>
      <p>We publish each edition with a date and version number. The edition you accepted stays on record. We’ll ask for your agreement when a change requires it. If a provision can’t be enforced, the rest still applies. You keep any rights the law gives you that can’t be waived.</p></section>
  </article>`;
}
