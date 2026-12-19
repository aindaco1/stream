import { escapeHtml, renderPosterParts, selectedFields } from './film-embed.js';
import { exampleTitle, examplePrices } from './example-checkout.js';
import { socialPreview } from '@dustwave/site-shell/social-preview';
import { previewImage } from './oembed.js';
import { shareHead } from './workspace-assets.js';
import { siteIcons } from './site-frame.js';

export function renderPlayer(template, { published, style, fields, program, posterUrl, previewSeconds, payable, checkout, recovery, mode, discovery = '', playerUrl, example = false, editor = false }) {
  const title = escapeHtml(published?.title || 'Private screening');
  const description = published?.info?.synopsis && fields.some(field => field.name === 'synopsis')
    ? published.info.synopsis : published ? `Watch ${published.title} in the filmmaker’s Stream player.` : 'Private screening.';
  const values = {
    siteIcons, discovery,
    shareHead: published && playerUrl ? shareHead + socialPreview({
      title: published.title, url: playerUrl, description,
      ...previewImage(new URL(playerUrl))
    }) : '',
    playerShare: published && playerUrl ? `<div class="stream-share" hidden${posterUrl ? ' data-poster-image' : ''}></div>` : '',
    paymentMode: mode, playerScript: editor ? '/setup/poster-display.js' : example ? '/play-excerpt.js' : '/app.js',
    title, description: escapeHtml(description), style, poster: posterUrl ? ` poster="${escapeHtml(posterUrl)}"` : '',
    playerFallback: playerUrl ? `<label id="player-fallback">Player won’t load? Copy this link and paste it into a new tab.<input readonly type="url" value="${escapeHtml(playerUrl)}"></label>` : '',
    downloadControl: example ? '<a id="example-download" href="/example/market-street/film.mp4" download="A Trip Down Market Street.mp4">Download the film (MP4, 18.4 MB)</a>'
      : '<form id="download" method="post"><input type="hidden" name="receipt"><button type="button">Download film</button></form>',
    demoConfirm: example ? '<button type="button" id="demo-confirm"></button><p>No card needed. You won’t be charged.</p>' : '',
    paymentCredit: example ? '' : 'Stream · All sales are final · Payments by Stripe',
    exampleOffers: example ? '<button type="button" id="example-offers" class="secondary" disabled>Try renting or buying</button>' : '',
    previewSource: example ? ' src="/market-street-excerpt.mp4"' : '',
    ...renderPosterParts(published, fields, style, program),
    programStyles: program || editor ? '<link rel="stylesheet" href="/program-lineup.css">' : '',
    program: program ? escapeHtml(JSON.stringify(program)) : '',
    checkout: String(payable), salesTerritory: escapeHtml(checkout?.salesTerritory ?? ''),
    manualNm: String(payable && checkout?.manualNmEnabled === true), preview: published ? previewSeconds ?? 10 : 0,
    emailRecovery: String(Boolean(recovery && payable)), published: String(Boolean(published)),
    couponField: payable && !example ? '<details id="coupon-choice"><summary>Have a coupon?</summary><label>Coupon code<input id="coupon-code" type="text" maxlength="40" autocapitalize="characters" autocomplete="off" spellcheck="false"></label></details>' : '',
    watermarkNotice: editor || (published?.screenerWatermark && published.prices?.rent)
      ? `<p id="watermark-notice"${editor ? ' hidden' : ''}>This rental briefly displays a code linked to your order.</p>` : '',
    rent: published?.prices?.rent ?? '', buy: published?.prices?.buy ?? '', rentalHours: published?.rentalHours ?? 48
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
}

function paymentHeaders(ancestors) {
  return {
    'Referrer-Policy': 'strict-origin',
    'Content-Security-Policy': [
      "default-src 'none'", "script-src 'self' https://js.stripe.com https://*.js.stripe.com https://checkout.stripe.com",
      "style-src 'self'", "connect-src 'self' https://api.stripe.com https://checkout.stripe.com https://link.com https://*.link.com",
      "frame-src 'self' https://js.stripe.com https://*.js.stripe.com https://checkout.stripe.com https://hooks.stripe.com https://link.com https://*.link.com",
      "img-src 'self' data: https://*.stripe.com https://*.link.com", "media-src 'self' blob:", "worker-src 'none'",
      'frame-ancestors ' + ancestors, "base-uri 'none'", "form-action 'self'"
    ].join('; ')
  };
}

export const stripePlayerHeaders = paymentHeaders('*');

export function examplePlayer(template) {
  const film = {
    title: exampleTitle, duration: 579, prices: examplePrices, rentalHours: 48,
    info: { byline: 'the Miles Brothers', synopsis: 'A cable car threads its way through San Francisco traffic in 1906, days before the earthquake.',
      credits: [{role: 'Filmed by', name: 'Miles Brothers'}, {role: 'Archival print', name: 'Library of Congress'}] }
  };
  return renderPlayer(template, { published: film, fields: selectedFields('byline,synopsis,credits'), style: 'broadside',
    posterUrl: '/market-street-still.webp', previewSeconds: 10, mode: 'example', payable: false, example: true });
}

export function editorPosterFrame(template, playback) {
  return renderPlayer(template, { published: {title: 'Poster preview'}, style: 'broadside',
    fields: [], ...playback, editor: true });
}
export const editorPosterHeaders = {
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'",
  'X-Frame-Options': 'SAMEORIGIN', 'Cache-Control': 'no-store'
};

// The public sample plays local media and cannot open a payment session.
export const exampleHeaders = {
  ...editorPosterHeaders,
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'"
};
