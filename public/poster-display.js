// The workspace supplies unsaved display fields directly to its same-origin frame.
import { infoFields, renderPosterParts } from './film-embed.js';
import { attachProgram } from './program-player.js';
import { displayOfferPrices, offerTerms } from '/offer-display.js';

const main = document.querySelector('main');
const byId = id => document.getElementById(id);
const frame = window.frameElement;
const video = main.querySelector('video');
const titleBlock = main.querySelector('.title-block');
let previousParts = {}, programView, previousLineup;

function mediaAttribute(name, url) {
  if (!url) video.removeAttribute(name);
  else if (video.getAttribute(name) !== url) video.setAttribute(name, url);
}

for (const control of main.querySelectorAll('button, video, input, select, details')) control.inert = true;

window.addEventListener('renderposter', ({detail: draft}) => {
  const {title, style, info, program, previewSeconds, artwork, prices, rentalHours} = draft;
  const parts = renderPosterParts({title, duration: draft.duration, info}, infoFields, style, program);
  if (parts.masthead !== previousParts.masthead) main.querySelector('.poster-head').outerHTML = parts.masthead;
  if (parts.detailsTitle !== previousParts.detailsTitle) {
    titleBlock.querySelector('h1')?.remove();
    titleBlock.insertAdjacentHTML('afterbegin', parts.detailsTitle);
  }
  if (parts.filmInfo !== previousParts.filmInfo) {
    main.querySelector('.details > .film-info')?.remove();
    titleBlock.insertAdjacentHTML('afterend', parts.filmInfo);
  }
  previousParts = parts;
  document.title = title + ' · Stream';
  const {body} = document;
  Object.assign(body.dataset, {poster: style, preview: previewSeconds, rent: prices?.rent ?? '', buy: prices?.buy ?? '', rentalHours});
  body.classList.toggle('is-program', Boolean(program));
  if (program) {
    const lineupKey = JSON.stringify(program.lineup.map(({id, role, title}) => [id, role, title]));
    if (programView) programView.updatePoster(program, lineupKey !== previousLineup);
    else programView = attachProgram(program, '', undefined, undefined, item => item.artwork);
    previousLineup = lineupKey;
  }
  video.setAttribute('aria-label', title);
  mediaAttribute('poster', artwork);
  video.controls = previewSeconds > 0;
  mediaAttribute('src', video.controls && draft.clipUrl);
  const play = byId('play');
  play.hidden = !previewSeconds;
  play.textContent = 'Play ' + previewSeconds + '-second preview';
  byId('restore-tools').hidden = body.dataset.emailRecovery !== 'true';
  byId('purchase').hidden = true;
  if (!previewSeconds && body.dataset.checkout === 'true') {
    const closed = body.dataset.salesTerritory === 'closed';
    const offers = closed ? [] : ['rent', 'buy'].filter(kind => prices?.[kind] > 0);
    byId('purchase').hidden = !closed && !offers.length;
    byId('tip-choice').hidden = !offers.length;
    byId('coupon-choice').hidden = !offers.length;
    displayOfferPrices(offers, Boolean(program), false);
    byId('terms').textContent = offerTerms(offers, program, rentalHours, body.dataset.paymentMode !== 'live', closed);
    byId('watermark-notice').hidden = !(draft.watermark && prices?.rent);
  }
});

if (frame) {
  new ResizeObserver(() => {
    const height = Math.ceil(main.getBoundingClientRect().height);
    if (height) frame.height = Math.max(401, height);
  }).observe(main);
  frame.dispatchEvent(new Event('posterready'));
}
