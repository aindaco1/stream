import { embedLayout, escapeHtml, iframeCode, infoFields, posterStyles, selectedFields } from './film-embed.js';

// Only accept the display options produced by the dashboard. Never fetch the
// supplied URL or reflect checkout, invitation or recovery parameters.
export function playerId(url, origin) {
  if (url.origin !== origin || url.username || url.password || url.href.includes('#')) return;
  const params = url.searchParams;
  for (const key of params.keys()) {
    if (!['poster', 'show'].includes(key) || params.getAll(key).length !== 1) return;
  }
  if (params.has('poster') && !posterStyles.has(params.get('poster'))) return;
  const show = params.get('show');
  if (show && show !== 'none' && selectedFields(show).map(field => field.name).join(',') !== show) return;
  return /^\/embed\/([a-z0-9-]+)$/.exec(url.pathname)?.[1];
}

export function publicPlayer(url, origin) {
  const clean = new URL(url);
  for (const key of ['fbclid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    if (clean.searchParams.has(key)) clean.searchParams.delete(key);
  }
  return playerId(clean, origin) ? clean : null;
}

export function previewImage(player) {
  return { image: player.origin + player.pathname + '/card.jpg', width: 1200, height: 630 };
}

export function discoveryLink(player, origin) {
  if (!playerId(player, origin)) return '';
  const endpoint = new URL('/oembed', origin);
  endpoint.searchParams.set('url', player.href);
  endpoint.searchParams.set('format', 'json');
  return `<link rel="alternate" type="application/json+oembed" href="${escapeHtml(endpoint.href)}">`;
}

export function serveOEmbed(params, origin, catalog, send, fail) {
  for (const key of ['url', 'format', 'maxwidth', 'maxheight']) {
    if (params.getAll(key).length > 1) return fail(400);
  }
  if (params.has('format') && params.get('format') !== 'json') return fail(501);
  for (const key of ['maxwidth', 'maxheight']) {
    if (params.has(key) && !/^[1-9]\d{0,8}$/.test(params.get(key))) return fail(400);
  }
  const input = URL.parse(params.get('url'));
  if (!input) return fail(400);
  const player = publicPlayer(input, origin);
  if (!player) return fail(404);
  const id = playerId(player, origin);
  const film = id && catalog?.get(id, { entitled: false });
  if (!film || film.id !== id) return fail(404);

  const card = previewImage(player);
  const program = film.type === 'program';
  const show = player.searchParams.get('show');
  const fields = program && show === null ? infoFields : selectedFields(show || '');
  const populated = fields.filter(field => program || film.info?.[field.name]).map(field => field.name);
  const layout = embedLayout(player, fields, populated, program, undefined, film.lineup?.length);
  const width = Math.min(640, Number(params.get('maxwidth')) || 640);
  const height = Math.min(layout.height, Number(params.get('maxheight')) || layout.height);
  return send(200, 'application/json; charset=utf-8', JSON.stringify({
    version: '1.0', type: 'video', provider_name: 'Stream', provider_url: 'https://streamyourfilm.com/',
    thumbnail_url: card.image, thumbnail_width: card.width, thumbnail_height: card.height,
    title: film.title, width, height, html: iframeCode({ src: player.href, width, height }, film.title)
  }), { 'Access-Control-Allow-Origin': '*' });
}
