import { filmNavigation, titleActions } from './film-workspace.js';
import { billingPanel, storageSize } from './storage-billing.js';
import { couponPanel } from './coupons.js';
import { lastClosedMonth, reportingMonth } from './nm-tax-report.js';
import { bucketSelection, hasVideoExtension } from './bucket-videos.js';
import { platformSorts, sumFilmStats } from './analytics.js';
import { overviewHeadline, platformHistory, revenueHistory } from './dashboard-overview.js';
import { savedPreviewSeconds } from './prices.js';
import { formatDuration, hidden, priceFields, programOfferSummary, rowActions } from './offer-fields.js';
import { payoutCountryOptions } from './payout-countries.js';
import { workspacePage } from './workspace-page.js';
export { workspacePage };
import { posterWorkspace, thumbnailEditor } from './thumbnail-view.js';
import { renderProgramEditor } from './program-editor.js';
import { subtitleEditor } from './subtitle-editor.js';
import { renderR2Card, renderR2TokenForm, renderStripeCard } from '@dustwave/admin-shell/provider-setup';

import { creditEntries, embedLayout, escapeHtml, iframeCode, infoFields, lineupSummary, posterChoice, posterOptions, selectedFields } from './film-embed.js';

export function renderStripeCountryForm(csrf, mode) {
  const options = payoutCountryOptions.map(({ code, label }) => `<option value="${code}">${escapeHtml(label)}</option>`).join('');
  return `<p>Choose the country where your business is registered. If you work as an individual, choose where you do business.</p>
    <form method="post" action="/setup/stripe/start" class="provider-form">
      ${hidden('csrf', csrf)}${hidden('mode', mode)}
      <label>Business country or region <select name="country" required>
        <option value="" selected disabled>Choose a country or region</option>${options}</select></label>
      <button type="submit">Continue to Stripe</button>
    </form>
    <p><a href="/setup/settings#payments">Back to payments</a></p>`;
}

function stripeCard(stripe, csrf) {
  const ready = stripe.status === 'ready';
  const statuses = {
    unconnected: 'Not connected',
    ready: 'Connected',
    pending: 'Under review',
    unavailable: 'Needs a status check',
    action_required: 'More information needed',
    restricted: 'Payments unavailable'
  };
  let description = 'Connect Stripe when you\'re ready to rent or sell your films.';
  if (!stripe.configured) description = 'Stripe isn\'t set up for this workspace yet. You can still share private screenings.';
  else if (ready) {
    description = stripe.businessName && stripe.businessName !== stripe.accountId ? stripe.businessName : '';
    if (!description && stripe.accountId) description = `Account ending in ${stripe.accountId.slice(-4)}`;
  }
  else if (stripe.status === 'pending') description = 'Stripe is reviewing your account information.';
  else if (stripe.status === 'unavailable') description = 'Check the connection again. If Stripe asks, reconnect the same account.';
  else if (stripe.reason) description = stripe.reason;
  else if (stripe.status === 'action_required') description = 'Continue setup to see what Stripe still needs from you.';

  return renderStripeCard({
    title: stripe.mode === 'test' ? 'Stripe · Test payments' : 'Stripe', showGuide: false,
    status: stripe.configured ? (statuses[stripe.status] || 'Not connected') : 'Setup unavailable',
    // The shared renderer uses this flag to hide onboarding controls. Status
    // text and payment authorization retain their independent provider values.
    description, csrfToken: csrf, ready: ready || stripe.status === 'pending' || stripe.unsupportedCountry, existingOAuth: stripe.existingAvailable === true,
    resume: stripe.hasAccount === true || stripe.creating === true,
    action: stripe.configured ? '/setup/stripe/start' : undefined,
    checkAction: stripe.configured && stripe.hasAccount ? '/setup/stripe/check' : undefined,
    resetHref: stripe.canReset ? '/setup/stripe/reset' : undefined
  }) + '<a href="/setup/faq#payments">Stripe setup, fees and payouts FAQ</a>' +
    (stripe.availability ? `<p class="payment-availability hint">${escapeHtml(stripe.availability)}</p>` : '');
}

export function renderStripeReset(csrf, mode, state, confirmation) {
  const name = state.businessName || state.accountId;
  const connection = name ? `<strong>${escapeHtml(name)}</strong>` : 'this unfinished connection';
  return `<p>Reset ${connection} for ${mode === 'test' ? 'sandbox' : 'live'} payments in Stream?</p>
    <p>New sales pause until you connect Stripe again. Earlier payments stay with their original account, and viewers keep access to paid rentals and purchases.</p>
    <p>Your Stripe account stays open. Stream keeps the connection needed to verify earlier payments.</p>
    <form method="post" action="/setup/stripe/reset">${hidden('csrf', csrf)}${hidden('confirmation', confirmation)}
      <div class="film-actions"><button type="submit">Reset Stripe connection</button><a href="/setup/settings#payments">Cancel</a></div></form>`;
}

const uploadOptions = { storageAccess: 'uploads', uploadConsent: 'I authorize Stream to encrypt and store this bucket key for video and thumbnail uploads.' };

// The shared R2 forms use disclosures. Present each alternative as a labeled
// section in Stream while preserving the provider's fields and actions.
function providerSections(html) {
  return html.replaceAll(/<details(\s[^>]*)?>/g, '<section$1>').replaceAll('</details>', '</section>')
    .replaceAll('<summary>', '<h3>').replaceAll('</summary>', '</h3>');
}

export function renderBucketAccess(csrf, location, error, action, replacing) {
  const back = action === '/setup/r2/access' ? '<a href="/setup/settings?bucket=change#storage">Choose another bucket</a>' : '<a href="/setup/settings#storage">Back to Storage</a>';
  return (error ? `<p class="feedback error" role="alert">${escapeHtml(error)}</p>` : '') +
    providerSections(renderR2TokenForm({ ...location, ...uploadOptions, csrfToken: csrf, action, buttonLabel: replacing ? 'Save replacement key' : undefined })) +
    (action === '/setup/r2/access' ? '<p class="hint">Give this key access only to your film bucket. You can set up reporting separately in the next step.</p>' : '') +
    `<p>${back}</p>`;
}

function storageCard(r2, draft, csrf, chooseBucket) {
  const connected = r2.status === 'ready';
  const faq = '<a href="/setup/faq#storage">Storage setup and pricing FAQ</a>';
  const description = connected ? `${r2.bucket}${r2.uploads ? '' : ' (read-only)'}` : 'Connect a private bucket for your films and thumbnails.';
  if (connected && !chooseBucket) {
    const report = r2.billing;
    const bucketClass = report?.storageClass === 'InfrequentAccess' ? 'Infrequent Access' : report?.storageClass;
    return `<section class="provider-card provider-card--r2 storage-connection" aria-label="Cloudflare R2">
      <div class="section-head">
        <div class="settings-title"><h2>Cloudflare R2</h2><p class="provider-status" role="status">Connected</p></div>
        ${faq}
      </div>
      <div class="section-head">
        <p class="provider-description"><strong>${escapeHtml(description)}</strong>${report ?
          ` · ${escapeHtml(bucketClass ? bucketClass + ' bucket' : 'Bucket class unverified')} · ${Number.isFinite(report.bucketBytes) ? storageSize(report.bucketBytes) : 'Size unavailable'}` : ''}</p>
        <div class="film-actions">
          <a href="/setup/r2/uploads">${r2.uploads ? 'Replace R2 key' : 'Enable film and thumbnail uploads'}</a>
          <a href="/setup/settings?bucket=change#storage">Use a different bucket</a>
        </div>
      </div>
    </section>` + billingPanel(r2, report, csrf);
  }
  const card = providerSections(renderR2Card({
    ...uploadOptions, title: 'Cloudflare R2', showGuide: false,
    status: connected ? 'Connected' : 'Not connected',
    description, action: '/setup/r2', guideAction: '/setup/r2/location',
    csrfToken: csrf, values: draft
  }));
  if (!connected) return billingPanel(r2, null, csrf) + card + faq;
  return card + '<a href="/setup/settings#storage">Cancel bucket change</a>' + faq;
}

function priceEditor(item, csrf) {
  const program = Boolean(item.members);
  const action = program ? '/setup/program/' + escapeHtml(item.id) : '/setup/dashboard/settings';
  return `<form class="price-editor" aria-label="Edit prices and playback for ${escapeHtml(item.title)}" method="post" action="${action}">
    ${hidden('csrf', csrf)}${program ? hidden('version', item.version) : hidden('filmId', item.id)}
    ${priceFields(item, program)}
    ${program && item.published ? '<p class="hint">To show viewers the new prices, choose Publish changes in Details.</p>' : ''}
    <button type="submit"${program ? ' name="action" value="save-prices"' : ''}>Save prices</button>
  </form>`;
}

export function filmSection({ r2, rights, draft, csrf }) {
  const fields = hidden('csrf', csrf) + hidden('draftId', draft.id);
  const otherFile = draft.objectKey && !hasVideoExtension(draft.objectKey);
  if (r2.status !== 'ready') {
    return '<p>Connect your <a href="/setup/settings#storage">storage bucket</a> to add your first film.</p>';
  }
  const identity = draft.programTarget ? '' : `<label>Film title<input id="film-title" name="title" type="text" maxlength="160"${rights.accepted ? ' required' : ''} value="${escapeHtml(draft.title)}"></label>`;
  const withPoster = content => draft.programTarget ? content : posterWorkspace(draft, content);
  if (!rights.accepted) {
    return withPoster(`<p>Before you choose a file, confirm you have the right to share this film.</p>
      <form id="info-${escapeHtml(draft.id)}" data-poster-form method="post" action="/setup/rights">${fields}${identity}
        <label class="rights-choice"><input name="rightsAccepted" type="checkbox" value="yes" required>
          <span>${escapeHtml(rights.statement)}</span></label>
        <button type="submit">Confirm rights and continue</button>
      </form>`);
  }
  return withPoster(`
    <form method="post" action="/setup/film" id="info-${escapeHtml(draft.id)}" data-poster-form data-film-form>${fields}
      ${draft.programTarget ? `<label>Video title<input id="film-title" name="title" type="text" maxlength="160" required value="${escapeHtml(draft.title)}"></label>` : identity}
      <p class="hint">Choose an MP4, MOV or MKV up to 10 GB and four hours long. Use H.264, H.265 (HEVC), AV1 or VP9. Include embedded subtitles or add SRT tracks after saving. <a href="/setup/faq#tv">TV export settings</a></p>
      ${r2.uploads ? `<div class="video-upload">
        <label>Video file<input type="file" accept=".mp4,.mov,.mkv,video/mp4,video/quicktime,video/x-matroska" data-video></label>
        <p data-upload-status role="status" aria-live="polite"></p><progress data-upload-progress value="0" max="1" hidden></progress>
        <button class="secondary" type="button" data-cancel-upload hidden>Discard unfinished upload</button></div>` :
        '<p><a href="/setup/r2/uploads">Enable uploads in Storage settings</a> to choose a video from this device.</p>'}
      ${hidden('activeBucket', bucketSelection(r2))}
      <section class="film-guide file-picker" data-bucket-picker><h3>Use an existing file</h3>
        <label>Video in your bucket<select id="object-key" name="objectKey">
          <option value="">Choose a video</option>${draft.objectKey ? `<option selected${otherFile ? ' data-other="true"' : ''} value="${escapeHtml(draft.objectKey)}">${escapeHtml(draft.objectKey)}</option>` : ''}</select></label>
        <label class="rights-choice"><input type="checkbox" data-all-files${otherFile ? ' checked' : ''}>Show all files</label>
        <p class="hint" role="status" data-file-status></p>
        <div class="film-actions"><button type="button" class="secondary" data-more-files hidden>Load more files</button>
          <button type="button" class="secondary" data-preview-file${draft.objectKey ? '' : ' hidden'}>Preview selected video</button></div>
        <video data-file-preview controls playsinline preload="none" aria-label="Selected file preview" hidden></video>
      </section>
      ${draft.programTarget ? '' : priceFields({ ...draft, prices: draft.prices ?? { rent: null, buy: null } })}
      <div class="film-actions"><button type="submit">${draft.programTarget ? 'Add video to program' : 'Check film and create preview'}</button>
        <button class="secondary" type="submit" name="intent" value="save" formnovalidate>Save draft</button></div>
    </form>`);
}

function sectionTabs(label, initial, sections) {
  const links = sections.map(({ id, name, href }) => `<a href="${href || '#'+id}" id="tab-${id}" data-tab="${id}">${name}</a>`).join('');
  const panels = sections.map(({ id, content }) => `<div class="workspace-panel" id="${id}">${content}</div>`).join('');
  return `<div class="workspace-sections" data-initial="${initial}">
    <nav class="tab-bar subtabs" aria-label="${label}">${links}</nav>${panels}</div>`;
}

export function renderSettingsPage({ couponSettings, filmmaker = {}, csrf, stripe = {}, r2 = {}, draft = {}, error, notice, initialSection, chooseBucket = false }) {
  const initial = initialSection || 'storage';
  return workspacePage('Settings', csrf, `<div class="workspace-intro"><h1>Settings</h1>
      ${filmmaker.name ? `<p class="account">Signed in as ${escapeHtml(filmmaker.name)}</p>` : ''}</div>
      ${error ? `<div class="feedback error" role="alert">${escapeHtml(error)}</div>` : ''}
      ${notice ? `<div class="feedback" role="status">${escapeHtml(notice)}</div>` : ''}
      ${sectionTabs('Settings sections', initial, [
        { id: 'storage', name: 'Storage', content: storageCard(r2, draft, csrf, chooseBucket) },
        { id: 'payments', name: 'Payments', content: stripeCard(stripe, csrf) },
        { id:'coupons', name:'Coupons', href:'/setup/settings?section=coupons#coupons', content: couponSettings ? couponPanel(csrf,couponSettings)
          : '<a data-load-section href="/setup/settings?section=coupons#coupons">Manage coupons</a>' }
      ])}`);
}

const platformHeadline = { income:'Stream income', netRevenue:'Filmmaker net', revenue:'Gross sales', paidOrders:'Paid orders', tipRate:'Tip rate' };
const platformViewing = { previews:'Preview starts', plays:'Paid plays', averageWatch:'Avg. watch time', rentals:'Rentals', purchases:'Purchases' };
const detailLabels = {
  previews: 'Preview starts', revenue: 'Revenue',
  processingFees: 'Stripe fees', filmTaxFees: 'Stripe Tax fees', taxCollected: 'Tax charged'
};
const platformFees = { processingFees:'Card fees', filmTaxFees:'Stripe Tax fees', taxCollected:'Tax charged', tipCardFees:'Tip card fees', tipTaxFees:'Tip tax fees' };
const moneyFields = new Set(['income', 'tipCardFees', 'revenue', 'netRevenue', 'processingFees', 'filmTaxFees', 'tipTaxFees', 'platformTips', 'taxCollected']);
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const count = new Intl.NumberFormat('en-US');
function displayStat(stats, key) {
  if (key === 'tipRate') return stats.paidOrders ? Math.round(100 * stats.tippedOrders / stats.paidOrders) + '%' : '—';
  if (key === 'netPerOrder') {
    const orders = stats.rentals + stats.purchases;
    return orders ? usd.format(stats.netRevenue / orders / 100) : '—';
  }
  if (key === 'watchSeconds') {
    if (!stats.timedPlays) return '—';
    const seconds = stats.watchSeconds;
    return formatDuration(seconds >= 3600 ? Math.round(seconds / 60) * 60 : seconds) || '0 sec';
  }
  if (key === 'averageWatch') {
    if (!stats.timedPlays) return '—';
    return formatDuration(Math.round(stats.watchSeconds / stats.timedPlays)) || '0 sec';
  }
  if ((key === 'filmTaxFees' || key === 'tipTaxFees') && stats.pendingTaxFees) {
    return stats[key] ? usd.format(stats[key] / 100) + ' + pending' : 'Pending';
  }
  return moneyFields.has(key) ? usd.format(stats[key] / 100) : count.format(stats[key]);
}
function statsList(stats, id = 'overview', { history, platform = false } = {}) {
  const reported = stats.rentals + stats.purchases - stats.estimatedOrders;
  const payments = n => n + (n === 1 ? ' payment' : ' payments');
  const explanations = {
    previews: 'Each time someone starts a free preview counts, even if they\'ve seen it before.',
    plays: 'Each time someone starts a film they rented or bought. If they rent a program and start two shorts, that\'s two plays.',
    averageWatch: 'How long people watched a rental or purchase, on average. Pauses, buffering and skipped footage don\'t count. A dash means we haven\'t timed a play yet.',
    watchSeconds: 'Time spent watching rentals and purchases, including scenes people replayed. We leave out previews, private screenings and older plays we couldn\'t time.',
    rentals: 'Renting a whole program counts as one rental. Free rentals with a coupon count too.',
    purchases: 'Buying a whole program counts as one purchase. Free purchases with a coupon count too.',
    netPerOrder: 'Net revenue divided by the number of completed rentals and purchases, including $0 orders. This can change as Stripe confirms fees.',
    revenue: 'The film and program prices viewers paid, before fees and payment adjustments. Tips and sales tax are counted separately.',
    netRevenue: 'What filmmakers keep after card fees, their share of confirmed Stripe Tax fees, and any adjustments Stripe has recorded against the sale.' +
      (stats.estimatedOrders ? ' Card fees are still estimated for ' + payments(stats.estimatedOrders) + '.' : '') +
      (stats.pendingTaxFees ? ' The Stripe Tax fee is still pending for ' + payments(stats.pendingTaxFees) + '.' : ''),
    processingFees: 'These are the card fees for the sale. Stream covers any extra fees on platform tips. We use an estimate until Stripe confirms each fee.' +
      (reported ? ' Stripe has confirmed ' + usd.format(stats.reportedFees / 100) + ' on ' + payments(reported) + '.' : '') +
      (stats.estimatedOrders ? ' The remaining ' + usd.format((stats.processingFees - stats.reportedFees) / 100) + ' is estimated for ' + payments(stats.estimatedOrders) + '.' : ''),
    filmTaxFees: 'The filmmaker\'s share of Stripe\'s fee for calculating tax on film or program sales. Stream covers the tip\'s share.' +
      (stats.pendingTaxFees ? ' Awaiting confirmation for ' + payments(stats.pendingTaxFees) + '.' : ''),
    taxCollected: 'The original tax at checkout, including any tax that came out of the tip.',
    income: 'Tips after tax and the extra fees Stream pays. We exclude payments with pending fees, refunds, revoked access or unresolved or lost disputes.' +
      (stats.excludedTips ? ' Before those exclusions, tips less recorded fees and tax total ' + displayStat(stats, 'platformTips') + '.' : ''),
    tipCardFees: 'The extra card fees Stream covers when a viewer tips.',
    paidOrders: 'Completed rentals and purchases with a payment, including orders later refunded. Free coupons don’t count.',
    tipRate: count.format(stats.tippedOrders) + ' of ' + count.format(stats.paidOrders) + ' paid orders included a platform tip at checkout, before any refunds.',
    tipTaxFees: 'The part of the confirmed Stripe Tax fee paid from the Stream tip.'
  };
  const list = labels => '<dl class="film-stats">' + Object.entries(labels).map(([key, label]) =>
    `<div data-stat="${key}"><dt data-field-help="${escapeHtml(explanations[key])}">${label}</dt><dd>${displayStat(stats, key)}</dd></div>`
  ).join('') + '</dl>';
  const taxFee = stats.filmTaxFees ? ' − ' + usd.format(stats.filmTaxFees / 100) + ' confirmed Stripe Tax fees' : '';
  const adjustmentNote = stats.paymentAdjustments > 0
    ? `<p class="hint net-calculation">${displayStat(stats, 'revenue')} revenue − ${displayStat(stats, 'processingFees')} Stripe fees` +
      `${taxFee} − ${usd.format(stats.paymentAdjustments / 100)} Stripe adjustment = <strong>${displayStat(stats, 'netRevenue')} net revenue</strong></p>`
    : '';
  const chart = history === undefined ? '' : `<div data-overview-part="history">${history}</div>`;
  const breakdown = platform
    ? list(platformViewing) + list(platformFees)
    : (history ? '<div class="section-head"><h3>Viewing and sales breakdown</h3><a href="/setup/settings#payments">Payment settings</a></div>' : '') + list(detailLabels);
  return `<div class="analytics-summary" data-report="${escapeHtml(id)}"${stats.estimatedOrders || stats.pendingTaxFees ? ' data-pending-fees' : ''}>
    ${platform ? list(platformHeadline) + chart : overviewHeadline(stats, list)}
    <section class="analytics-breakdown">${breakdown}${adjustmentNote}</section>
    ${platform ? '' : chart}</div>`;
}

function overviewHeader(admin = false) {
  return `<header class="section-head"><div class="settings-title"><h2>Overview</h2><span class="hint">All time</span></div>${analyticsGuide(admin)}</header>`;
}

function analyticsGuide(admin = false) {
  const faq = admin ? '/setup/admin/faq' : '/setup/faq';
  return `<p class="hint"><a href="${faq}#dashboard-analytics">How these numbers are calculated</a></p>`;
}

function watermarkForm(csrf, code = '', incomplete = false) {
  return `<form class="film-form" method="post" action="/setup/admin/watermark">
    ${hidden('csrf',csrf)}<label>Rental code<input name="code" required pattern="[A-Fa-f0-9]{8}" minlength="8" maxlength="8"
      spellcheck="false" autocomplete="off" value="${escapeHtml(code)}" placeholder="8 characters"></label>
    <button>${incomplete ? 'Continue lookup' : 'Find rental'}</button></form>`;
}

export function watermarkLookupPage(csrf, code, {incomplete, matches}, customer) {
  let result;
  if (incomplete) result = '<p>Older rentals are being indexed. Continue the lookup to check the next group.</p>';
  else if (!matches.length) result = '<p>No paid rental matches this code.</p>';
  else {
    const rows = matches.map(row => `<li><strong>${escapeHtml(row.title)}</strong> · ${escapeHtml(row.owner)} ·
      ${new Date(row.paidAt * 1000).toISOString().slice(0,10)} UTC · Stripe reference <code>${escapeHtml(row.intentId)}</code></li>`).join('');
    let detail;
    if (matches.length > 1) detail = 'Several rentals share this code. Check the film and payment details before identifying a customer.';
    else if (customer === undefined) detail = 'Stripe could not verify the checkout contact. Retry the lookup or review the payment in Stripe.';
    else if (customer === null) detail = 'Stripe has no email for this payment.';
    else detail = 'Email on the Stripe payment: <strong>' + escapeHtml(customer) + '</strong>';
    result = `<p>${detail}</p><ul>${rows}</ul><p class="hint">The code tells you which rental this copy came from. Several people may have used the same rental.</p>`;
  }
  return workspacePage('Rental watermark lookup',csrf,`<a href="/setup/admin">Platform analytics</a>
    <h1>Rental watermark lookup</h1>${result}${watermarkForm(csrf,code,incomplete)}`,{admin:true});
}

function platformDirectory(report, metricsOnly) {
  const { owner, rows, page, pages, total, sort } = report;
  const platform = owner === null;
  const url = (maker, number = 1, order = sort) => {
    const query = new URLSearchParams();
    if (maker !== null) query.set('maker', maker);
    if (number > 1) query.set('page', String(number));
    if (report.limit && report.limit !== '25') query.set('rows', report.limit);
    if (order !== 'income') query.set('sort', order);
    return '/setup/admin' + (query.size ? '?' + escapeHtml(query.toString()) : '');
  };
  const primary = { ...platformHeadline, plays:'Paid plays' };
  const labels = { ...primary, ...platformViewing, tippedOrders:'Tipped orders', excludedTips:'Tips excluded',
    platformTips:'Tips before adjustments', ...platformFees, transfersToReview:'Transfers to review' };
  const keys = Object.keys(labels);
  const column = key => !(key in primary) ? ' class="detail-column"' :
    ['income', 'netRevenue', sort].includes(key) ? '' : ' class="wide-column"';
  const body = rows.map(row => {
    const label = platform ? `<a href="${url(row.name)}">${escapeHtml(row.label)}</a>` : escapeHtml(row.title || 'Untitled program');
    const kind = platform ? libraryCounts(row) : row.id.startsWith('p-') ? 'Program' : 'Film';
    const cells = keys.map(key => {
      const share = key === 'income' && total.income > 0
        ? `<progress aria-label="Share of Stream income" value="${row.income}" max="${total.income}"></progress>` : '';
      return `<td${column(key)}>${displayStat(row, key)}${share}</td>`;
    }).join('');
    return `<tr data-report-row="${escapeHtml(platform ? row.name : row.id)}"><th scope="row">${label}<small>${kind}</small></th>${cells}</tr>`;
  }).join('');
  const tbody = `<tbody data-directory>${body}</tbody>`;
  if (metricsOnly) return '<table>' + tbody + '</table>';
  const heading = platform ? 'Filmmakers' : 'Films and programs';
  if (!rows.length) return `<section class="film-card"><h2>${heading}</h2><p>${platform ? 'No filmmakers yet.' : 'No films or programs yet.'}</p></section>`;
  function header(key, label) {
    const active = sort === key;
    const ascending = key === 'name';
    const sortable = platformSorts.includes(key);
    const order = active ? ` aria-sort="${ascending ? 'ascending' : 'descending'}"` : '';
    const arrow = active ? `<span aria-hidden="true"> ${ascending ? '↑' : '↓'}</span>` : '';
    return `<th scope="col"${ascending ? '' : column(key)}${order}>${sortable
      ? `<a href="${url(owner, 1, key)}#directory">${label}${arrow}</a>` : label}</th>`;
  }
  const paging = pages > 1 ? `<nav class="film-actions" aria-label="Report pages">
    ${page > 1 ? `<a href="${url(owner, page - 1)}#directory">Previous</a>` : ''} Page ${page} of ${pages}
    ${page < pages ? `<a href="${url(owner, page + 1)}#directory">Next</a>` : ''}</nav>` : '';
  return `<section id="directory" class="film-card platform-directory">
    <header class="section-head"><h2>${heading}</h2>
      <label class="analytics-columns"><input type="checkbox"> More columns</label></header>
    ${report.size > 25 ? `<div data-report-rows="${report.limit}" data-total="${report.size}" data-all="${report.allowAll}"></div>` : ''}
    <div class="analytics-table" role="region" aria-label="${heading} by performance" tabindex="0">
      <table><thead><tr>${header('name',platform ? 'Filmmaker' : 'Title')}${keys.map(k => header(k, labels[k])).join('')}</tr></thead>${tbody}</table>
    </div>${paging}
    <small class="hint detail-column">Tips before adjustments include refunded orders and reflect the tax and fees recorded so far. Stream income excludes adjusted orders and tips with pending fees.</small></section>`;
}

function libraryCounts({ films, programs }) {
  const n = (value, noun) => count.format(value) + ' ' + noun + (value === 1 ? '' : 's');
  return n(films,'film') + (programs ? ' · ' + n(programs,'program') : '');
}

function platformTools(csrf, live) {
  const month = lastClosedMonth();
  return `<div class="platform-tools">
    ${live ? `<section class="film-card"><h2>Monthly sales reconciliation</h2>
      <form method="post" action="/setup/admin/monthly-sales">
        ${hidden('csrf',csrf)}<label>Sales month<input type="month" name="month" required value="${month}" max="${month}"></label>
        <button>Reconcile sales</button></form></section>
    <section class="film-card"><h2>New Mexico sales</h2>
      <form method="get" action="/setup/admin/new-mexico.csv">
        <label>Reporting month<input type="month" name="month" required value="${reportingMonth()}"></label>
        <button class="secondary">Download totals</button></form>
      <small class="hint">District totals for orders where Stream calculated New Mexico tax.</small></section>` : ''}
    <section class="film-card"><h2>Rental watermark lookup</h2>${watermarkForm(csrf)}
      <small class="hint">Enter the eight characters shown in the footage.</small></section></div>`;
}

export function renderPlatformDashboard(csrf, report, metricsOnly = false, mode = 'test') {
  const { owner, total, makers, overdueFees } = report;
  const platform = owner === null;
  const back = '/setup/admin' + (report.sort === 'income' ? '' : '?sort=' + report.sort) + '#directory';
  const live = mode === 'live' && platform;
  const notes = [];
  if (live && overdueFees) notes.push(`<p class="feedback error"><a href="/setup/admin/tax-fees?overdue=1">
    ${overdueFees} filmmaker transfer${overdueFees === 1 ? ' has' : 's have'} waited over four days for fee confirmation. Review overdue fees</a></p>`);
  if (total.transfersToReview) notes.push(`<p><strong>Transfers to review (${total.transfersToReview})</strong> · Check adjusted charges in Stripe. An adjustment can hold an unpaid transfer or require a reversal after funds were sent.</p>`);
  if (total.excludedTips) notes.push(`<p>Stream income excludes ${total.excludedTips} tip${total.excludedTips === 1 ? '' : 's'} on adjusted orders or payments with pending fees.</p>`);
  if (total.pendingTaxFees || total.estimatedOrders) notes.push(live && total.pendingTaxFees
    ? '<p>Filmmaker net may change. <a href="/setup/admin/tax-fees">Review pending Stripe Tax fees</a></p>'
    : '<p>Filmmaker net may change as Stripe confirms fees.</p>');
  const alert = `<div class="platform-notes" data-transfer-alert aria-live="polite">${notes.join('')}</div>`;
  const overview = statsList(total, 'overview', { platform:true, history:platformHistory(report) });
  const directory = platformDirectory(report, metricsOnly);
  if (metricsOnly) return alert + overview + directory;
  return workspacePage('Platform analytics', csrf, `
    <header class="workspace-intro">${platform ? '' : `<a href="${back}">All filmmakers</a>`}
      <div class="section-head"><h1>${platform ? 'Platform analytics' : escapeHtml(report.label)}</h1>
      <p class="account">${platform ? count.format(makers) + (makers === 1 ? ' filmmaker' : ' filmmakers') + ' · ' : ''}${libraryCounts(total)}</p></div></header>
    <section class="film-card platform-overview" id="overview">${overviewHeader(true)}${overview}${alert}</section>
    ${directory}
    ${platform && mode !== 'signup' ? platformTools(csrf, live) : ''}`, { admin:true });
}

function creditEditor(film, limit) {
  const helpId = 'credits-help-' + escapeHtml(film.id);
  const entries = creditEntries(film.info?.credits);
  function row({role, name}) {
    return `<div class="credit-row">
      <label>Role <small>(optional)</small><input name="creditRole" maxlength="${limit}" aria-describedby="${helpId}" value="${escapeHtml(role)}" placeholder="Music by"></label>
      <label>Name or credit<input name="creditName" maxlength="${limit}" aria-describedby="${helpId}" value="${escapeHtml(name)}" placeholder="Name or names"></label>
      ${rowActions('credit')}</div>`;
  }
  return `<fieldset class="credit-editor" data-limit="${limit}"><legend data-help-id="${helpId}" data-field-help="List names or groups in billing order. Leave the role blank if you like. The credits wrap to fit the poster. Up to ${limit} characters total.">Credits</legend>
    <div class="credit-rows">${entries.map(row).join('')}${row({role:'',name:''})}</div>
    <button type="button" class="secondary add-credit" hidden>Add credit</button>
    <noscript>Save film details to add another credit. Clear both fields to remove one.</noscript></fieldset>`;
}

function filmInfoEditor(film, csrf, selection, style, saved) {
  const template = posterChoice(film.info?.posterTemplate);
  const field = name => {
    const {label, limit} = infoFields.find(entry => entry.name === name);
    if (name === 'credits') return creditEditor(film, limit);
    return `<div><label for="${escapeHtml(film.id)}-${name}">${label}</label>
      ${name === 'byline'
        ? `<input id="${escapeHtml(film.id)}-byline" name="byline" maxlength="${limit}" placeholder="Director\'s name or names" value="${escapeHtml(film.info?.byline)}">`
        : `<textarea id="${escapeHtml(film.id)}-${name}" name="${name}" rows="2" maxlength="${limit}">${escapeHtml(film.info?.[name])}</textarea>`}</div>`;
  };
  return `<form id="info-${escapeHtml(film.id)}" class="film-info-editor" data-poster-form method="post" action="/setup/dashboard/info">
    ${hidden('csrf', csrf)}${hidden('filmId', film.id)}${film.published ? hidden('show', selection) + hidden('poster', style === template ? '' : style) : ''}
    <div class="info-fields">
      <div><label for="${escapeHtml(film.id)}-title">Film title</label>
        <input id="${escapeHtml(film.id)}-title" name="title" type="text" maxlength="160" required pattern=".*\\S.*" value="${escapeHtml(film.title)}"></div>
      ${['byline', 'synopsis', 'message', 'credits'].map(field).join('')}
    </div><div class="film-actions"><button type="submit">Save film details</button>
    <span role="status" data-details-status>${saved ? 'Film details saved.' : ''}</span></div></form>`;
}

function embedBuilder(film, url, previewUrl, selection, style, program = false) {
  const fields = selectedFields(selection);
  const populated = infoFields.filter(({ name }) => program || film.info?.[name]).map(field => field.name);
  const lineupSize = film.publishedOffer?.lineup?.length ?? film.members?.length ?? 0;
  const layoutFor = source => embedLayout(source, fields, populated, program, style, lineupSize);
  const layout = layoutFor(url);
  const publicTitle = film.publishedOffer?.title ?? film.title;
  const code = iframeCode(layout, publicTitle);
  const options = infoFields.map(field =>
    `<label><input type="checkbox" name="include" value="${field.name}"${fields.includes(field) ? ' checked' : ''}> ${program && field.name === 'byline' ? 'Bylines' : field.label}</label>`).join('');
  let pricingNote = '';
  if (program && film.publishedOffer) {
    const published = programOfferSummary(film.publishedOffer);
    const draft = programOfferSummary(film);
    if (published !== draft) {
      pricingNote = `<aside class="offer-difference" aria-label="Unpublished pricing">
        <p><strong>Published</strong> ${escapeHtml(published)}</p>
        <p><strong>Saved draft</strong> ${escapeHtml(draft)}</p>
        <p><a href="/setup/preview/${escapeHtml(film.id)}">Preview saved draft</a></p></aside>`;
    }
  }
  return `<section class="film-sharing"${program ? ' data-program' : ''} id="embed-${escapeHtml(film.id)}" data-player="${escapeHtml(url)}" data-preview="${escapeHtml(previewUrl)}" data-populated="${populated.join(',')}" data-lineup-size="${lineupSize}">
    <div class="embed-controls"><h3>Embed this ${program ? 'program' : 'film'}</h3>
      <form method="get" action="/setup/dashboard#embed-${escapeHtml(film.id)}">${hidden('film', film.id)}
        <label>Poster style<select name="poster">${posterOptions(style)}</select></label>
        <fieldset class="embed-options"><legend>Include in this embed</legend><div class="embed-checks">${options}</div><p class="hint">The player skips any fields you left blank.</p></fieldset>
        <noscript><button>Update preview and code</button></noscript></form>
      <div><label for="code-${escapeHtml(film.id)}">Embed code</label>
        <textarea id="code-${escapeHtml(film.id)}" class="embed-code" readonly spellcheck="false" rows="3">${escapeHtml(code)}</textarea></div>
      <div class="film-actions"><button class="secondary copy-embed" type="button">Copy embed code</button>
        <button class="secondary copy-player" type="button">Copy player link</button><div class="stream-share" hidden${(film.publishedOffer ?? film).thumbnail ? ' data-poster-image' : ''}></div><span class="copy-status" role="status"></span></div>
      <div class="manual-copy" hidden><label>Public player link<input class="player-link" readonly value="${escapeHtml(layout.src)}"></label></div>
      <p class="hint">If your site asks for a URL, paste the player link. You can also link a still or a title to it. <a href="/setup/faq#embed">Where do I paste it?</a></p>
    </div>
    <div class="embed-preview"><div class="preview-heading"><h4>${program ? 'Published embed preview' : 'Live preview'}</h4><a class="public-player" href="${escapeHtml(layout.src)}">Open public player</a></div>
      ${pricingNote}${iframeCode(layoutFor(previewUrl), publicTitle, false)}</div>
    </section>`;
}

export function renderDashboard({ csrf, owner, vimeoAvailable = false, error, films, programs = [], recentRevenue, programExtras = [], extraTracks = new Map(), programNotice, origin, previewOrigin = origin, draft, completedDraft = films.some(film => film.id === draft.id), selectionFilm, tab, panel, programPreviewDuration, selection, poster, infoSaved = false, metricsOnly = false }) {
  const items = [...films, ...programs];
  const totals = sumFilmStats(items);
  const history = revenueHistory(recentRevenue, items) || (totals.revenue
    ? '<p class="hint">No revenue in the last 30 days.</p>'
    : '<p class="hint">After your first paid order, you\'ll see a 30-day revenue chart and your top titles here.</p>');
  const overview = statsList(totals, 'overview', { history });
  const report = item => statsList({ ...item.stats, ...item.lineupViews }, item.id);
  if (metricsOnly) return overview + items.map(report).join('');
  const activeFilms = films.filter(film => !film.archived);
  const activePrograms = programs.filter(program => !program.archived);
  const archived = items.filter(item => item.archived);
  const alert = error ? `<div class="feedback error" role="alert" tabindex="-1" autofocus>${escapeHtml(error.message || error)}${error.href
    ? ` <a href="${escapeHtml(error.href)}">${escapeHtml(error.label)}</a>` : ''}</div>` : '';
  const subtitleTracks = new Map([...films.map(film => [film.id, film.subtitleTracks]), ...extraTracks]);

  function details(item, selected, count) {
    const program = Boolean(item.members);
    const canPreview = program ? item.title && count >= 2
      : savedPreviewSeconds(item.previewSeconds, item.duration);
    const actions = titleActions(item, csrf, canPreview);
    if (item.archived) return actions;
    const fields = selected && selection !== undefined ? selection :
      infoFields.filter(({name}) => program || item.info?.[name]).map(({name}) => name).join(',');
    const template = program ? (item.published ? item.publishedOffer?.posterTemplate : item.posterTemplate) : item.info?.posterTemplate;
    const style = posterChoice((selected ? poster : null) ?? template);
    const path = '/embed/' + encodeURIComponent(item.id);
    const sharing = item.published ? embedBuilder(item, origin + path, previewOrigin + path, fields, style, program) : '';
    const editor = program
      ? renderProgramEditor(item, [...films, ...programExtras.filter(f => f.programId === item.id)], csrf, subtitleTracks)
      : posterWorkspace(item, filmInfoEditor(item, csrf, fields, style, infoSaved && selected) +
          thumbnailEditor(item, csrf) + subtitleEditor(item, csrf, item.subtitleTracks));
    const notice = program && selected && programNotice ? `<p class="feedback" role="status">${escapeHtml(programNotice)}</p>` : '';
    return notice + actions + editor + sharing;
  }

  function titleCard(item) {
    const program = Boolean(item.members);
    const selected = selectionFilm === item.id;
    const active = selected && ['price','screeners','analytics'].includes(tab) && !(item.archived && tab === 'price') ? tab : 'details';
    const count = item.members?.filter(m => m.role === 'film').length;
    const length = program ? lineupSummary(count) : formatDuration(item.duration);
    const status = item.archived ? (program ? 'Archived program' : 'Archived film') : item.published ? 'Published' :
      item.unavailableTitle ? 'Sales paused' : program ? 'Draft' : 'Private';
    let content;
    if (active === 'screeners') content = panel;
    else if (active === 'analytics') content = `<section class="section-stack title-sales"><h3>Lifetime viewing and sales</h3>${report(item)}</section>${panel}`;
    else if (active === 'price') content = priceEditor(program ? {...item, duration:programPreviewDuration} : item, csrf);
    else content = details(item, selected, count);
    return `<details class="dashboard-film" name="${item.archived ? 'archive' : program ? 'programs' : 'films'}" id="${escapeHtml(item.id)}"${selected ? ' open' : ''}>
      <summary><span class="film-title">${escapeHtml(item.title || 'Untitled program')}</span><span class="film-meta">${status} · ${length}</span></summary>
      <div class="film-panel">${filmNavigation(item, active)}${item.unavailableTitle ? `<p class="feedback error">Sales are paused because the original file for <strong>${escapeHtml(item.unavailableTitle)}</strong> changed or is missing. Restore the original or update the lineup. Publish the program again to reopen sales.</p>` : ''}
      ${selected ? alert : ''}${content}</div></details>`;
  }
  const createProgram = activeFilms.length >= 2 ? `<form action="/setup/program/create" method="post">${hidden('csrf', csrf)}<button type="submit" class="primary">Create program</button></form>` : '';
  const pendingProgramVideo = !completedDraft && draft.programTarget;
  const continueVideo = pendingProgramVideo ? `<a class="primary-link${createProgram ? ' secondary' : ''}" href="/setup/dashboard/new">Continue ${escapeHtml(draft.programTarget.role)} video</a>` : '';
  const add = completedDraft
    ? `<form method="post" action="/setup/next">${hidden('csrf', csrf)}${hidden('draftId', draft.id)}<button>Add a film</button></form>`
    : pendingProgramVideo ? '' : `<a class="primary-link" href="/setup/dashboard/new">${draft.title || draft.rights ? 'Continue film draft' : 'Add a film'}</a>`;
  return workspacePage('Dashboard', csrf, `<div class="workspace-intro"><h1>Dashboard</h1>
    <p class="account">Signed in as ${escapeHtml(owner)}</p></div>
    ${items.some(item => item.id === selectionFilm) ? '' : alert}
    <section class="film-card" id="overview">
      ${overviewHeader()}
      ${overview}</section>
    <section class="film-list" id="films"><header class="film-list-header"><h2>Films</h2><div class="film-actions">${add}${vimeoAvailable
      ? '<a class="primary-link secondary" href="/setup/vimeo">Import from Vimeo</a>'
      : '<button type="button" class="secondary import-soon" disabled>Import from Vimeo <small>Coming soon</small></button>'}</div></header>
      ${activeFilms.map(titleCard).join('') || '<p>No active films. Choose Add a film to get started.</p>'}</section>
    <section class="film-list" id="programs"><header class="film-list-header"><h2>Programs</h2><div class="film-actions">${continueVideo}${createProgram}</div></header>
      ${activePrograms.map(titleCard).join('') || (activeFilms.length < 2 ? '<p>Add at least two films to your library to create a program.</p>' : '<p>Put two or more films together for a private screening or sell them as a program.</p>')}</section>
    ${archived.length ? `<section class="film-list" id="archive"><h2>Archive</h2>${archived.map(titleCard).join('')}</section>` : ''}`, { dashboard: true, builder: items.length > 0, programEditor: programs.length > 0 });
}
