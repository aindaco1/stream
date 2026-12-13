// Archived text for existing acceptance receipts. Keep both editions unchanged.
export function renderAgreementV2(mode = 'test') {
  const live = mode === 'live';
  return `<article class="filmmaker-agreement reference-content">
    <header><h1>Filmmaker agreement</h1><p class="hint">Version 2 · December 13, 2026${live ? '' : ' · Test payments'}</p></header>
    <p>When you open a filmmaker account, you agree to these terms with Dust Wave, which operates Stream. If you’re signing up for a company or a filmmaking team, you confirm you can agree on its behalf.</p>
    <section><h2>Your film stays yours</h2><p>You and your collaborators keep your rights. Stream takes no ownership, distribution rights, exclusivity or royalties. You choose who to invite to a private screening, where to embed your work, what viewers can rent or download, and at what price. You can distribute it elsewhere at any time.</p></section>
    <section><h2>Only share work you can offer</h2><p>Before you upload or publish, make sure you have permission for everything you include, such as footage, music, performances, artwork and captions. Your permissions must cover the viewers who can watch your work and the uses you offer, including downloads if you enable them. Use Stream lawfully and describe your offer accurately.</p></section>
    <section><h2>What you ask Stream to do</h2><p>When you connect your storage, upload a film, share a screening link or publish a player, you authorize Stream and its service providers to carry out those choices. That includes reading files from your private bucket, preparing previews and playback, displaying the details you supply, sending invitations and delivering screenings, rentals and downloads on your behalf.</p>
      <p>You control your Cloudflare account and pay Cloudflare for storage and usage above your allowances.</p></section>
    <section><h2>Payments and fees</h2>
      ${live ? `<p>You set your prices in U.S. dollars. Connect Stripe and complete its verification before you publish a paid offer. When viewers rent or buy, they’re charged real money.</p>
      <p>Stream takes no cut of your price. You receive the proceeds in your connected Stripe account after card fees, your share of any Stripe Tax fees and any payment adjustments. If a viewer leaves Stream an optional platform tip, we cover the extra card and tax calculation fees on that tip.</p>
      <p>Transfers can take several days while Stripe confirms fees. Your bank payout follows your Stripe schedule. Stream handles marketplace transaction tax where it’s responsible for collection. You remain responsible for your income taxes and any other tax obligations that apply to your business.</p>` :
      '<p>This workspace uses Stripe test payments. No real money moves to you or Stream. Cloudflare can still bill you for storage and usage.</p>'}
      <p>See <a href="/faq#costs">what it costs</a> and <a href="/faq#tax">how tax works</a>.</p></section>
    <section><h2>Your account and your viewers</h2><p>Keep your sign-in links and storage credentials private. Cloudflare checks the sign-up and sign-in forms, Resend delivers emails and Stripe handles checkout. Stream uses account, order and playback information to sign you in, give viewers access and show you analytics.</p>
      <p>Only use viewer information you receive, including an invited viewer’s screening progress, to provide the viewing experience you offered, unless the viewer separately agrees to another use. Our <a href="/privacy">privacy policy</a> explains what we collect and how long we keep it.</p></section>
    <section><h2>Taking a film offline</h2><p>You can unpublish a film or program at any time. That ends new sales and public previews. Keep the original files and your storage connection available for viewers who already bought it or have time left on a rental. A download already delivered stays with the buyer.</p></section>
    <section><h2>If something goes wrong</h2><p>Keep a separate backup of your work. Features can change and service can be interrupted. Someone watching a film may be able to record it. Stream may pause access to address a rights complaint, account misuse or a legal or security issue. This agreement preserves any rights the law gives you that cannot be waived.</p>
      <p>For help with an order or a rights complaint, email <a href="mailto:info@dustwave.xyz">Stream support</a> with the player address and a description of the issue.</p></section>
  </article>`;
}
