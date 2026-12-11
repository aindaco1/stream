import { randomBytes } from 'node:crypto';
import { escapeHtml as h } from './film-embed.js';
import { passwordMatches } from './screening-links.js';
import { streamSender, sendStreamEmail, mailbox } from './stream-email.js';

export async function serveScreener({
  req,
  origin,
  path,
  send,
  body,
  store,
  connection,
  playlist,
  encrypt,
  env,
  mailFetch
}) {
  const route = /^\/s\/([a-f0-9-]{36}\.[\w-]{43})(?:\/(.*))?$/.exec(path);
  if (!route) return send(404, 'text/plain', 'Screening unavailable.');
  const [, token, action] = route,
    base = '/s/' + token + '/';
  const headers = {
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self' blob:; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  };
  const respond = (status, type, data, extra = {}) => send(status, type, data, { ...headers, ...extra });
  const redirect = () => respond(303, 'text/plain', '', { Location: base });
  const page = (status, inner) =>
    respond(
      status,
      'text/html; charset=utf-8',
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Private screening · Stream</title><link rel="stylesheet" href="/site-frame.css"><link rel="stylesheet" href="/filmmaker.css"></head><body><main class="setup-shell"><h1>Private screening</h1>' +
        inner +
        '</main></body></html>'
    );
  const unavailable = () =>
    page(410, '<p>This screening is unavailable. Contact the person who shared it.</p>');
  const link = store.screeningLink(token);
  if (!link) return unavailable();
  if (action === undefined) return redirect();
  const cookie = 'stream_screen';
  let device = (req.headers.cookie || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(cookie + '='))
    ?.slice(cookie.length + 1);
  const renewCookie = () => {
    headers['Set-Cookie'] =
      cookie +
      '=' +
      device +
      '; Path=' +
      base +
      '; Max-Age=86400; HttpOnly; SameSite=Strict' +
      (origin.startsWith('https:') ? '; Secure' : '');
  };
  if (!/^[\w-]{43}$/.test(device || '')) {
    if (action || req.method !== 'GET') return respond(403, 'text/plain', 'Open the screening link again.');
    device = randomBytes(32).toString('base64url');
    store.screeningVisit(link.id);
    renewCookie();
  }
  const form = (name, fields, button) =>
    '<form action="' +
    base +
    name +
    '" method="post">' +
    fields +
    '<button>' +
    h(button) +
    '</button></form>';
  const password = link.password
    ? '<label>Password <input name="password" type="password" required maxlength="200"></label>'
    : '';
  function unlock() {
    return page(
      200,
      link.restricted
        ? form(
            'request',
            password + '<label>Invited email <input name="email" type="email" required></label>',
            'Email my code'
          ) +
            form(
              'verify',
              '<label>Email code <input name="code" inputmode="numeric" maxlength="8" autocomplete="one-time-code" required></label>',
              'Verify email'
            )
        : form('unlock', password, 'Open screening')
    );
  }
  const access = () => store.screeningAccess(link.id, device);
  const state = access();
  if (req.method === 'POST') {
    if (req.headers.origin !== origin) return respond(403, 'text/plain', 'Open the form on Stream.');
    const data = new URLSearchParams((await body(req, 16384)).toString());
    if (['request', 'unlock', 'verify'].includes(action)) {
      if (!store.screeningAttempt(link.id))
        return respond(429, 'text/plain', 'Please try again in a minute.');
      if (action === 'verify') {
        if (!link.restricted || !store.verifyScreeningDevice(link.id, device, data.get('code') || ''))
          return page(403, '<p>Code unavailable. <a href="./">Request another code</a></p>');
        return redirect();
      }
      if (!(await passwordMatches(data.get('password'), link.password)))
        return page(403, '<p>Incorrect password. <a href="./">Try again</a></p>');
      if (action === 'request' && link.restricted) {
        const from = streamSender(env);
        if (!from) return page(503, '<p>Email delivery is unavailable. Contact the sender.</p>');
        const email = mailbox(data.get('email')) || '';
        const code = store.screeningChallenge(link.id, device, email);
        if (code) {
          const response = await sendStreamEmail({
            key: env.RESEND_API_KEY,
            fetchImpl: mailFetch,
            idempotencyKey: 'screen-' + randomBytes(16).toString('hex'),
            payload: {
              from,
              to: [email],
              subject: 'Your Stream screening code',
              text:
                'Enter this code in the browser where you requested it. It expires in 15 minutes.\n\n' + code
            }
          });
          await response.body?.cancel();
          if (!response.ok) return page(503, '<p>Email delivery is temporarily unavailable.</p>');
        }
        return page(
          200,
          '<p>If this address is invited, a verification code is on its way.</p>' +
            form(
              'verify',
              '<label>Email code <input name="code" inputmode="numeric" maxlength="8" required autocomplete="one-time-code"></label>',
              'Verify email'
            )
        );
      }
      if (action === 'unlock' && !link.restricted && store.verifyScreeningDevice(link.id, device, ''))
        return redirect();
      return unavailable();
    }
    if (action === 'start') renewCookie();
    if (action === 'start')
      return store.admitScreening(link.id, device)
        ? redirect()
        : page(403, '<p>No screening is available. Contact the sender.</p>');
    if (state?.session && action === 'progress') {
      if (data.get('session') !== state.session) return unavailable();
      store.recordAudience(
        link.owner,
        link.film,
        link.revision,
        'screener',
        state.session,
        data.get('report'),
        state.verifiedRecipient
      );
      if (data.get('ended') === '1') store.finishScreening(link.id, device, state.session);
      return respond(204, 'text/plain', '');
    }
    return unavailable();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD')
    return respond(405, 'text/plain', 'Use the screening link.');
  if (!state) return !action ? unlock() : unavailable();
  const film = store.screenerVersion(link.owner, link.film, link.revision);
  if (!film || film.revision !== link.revision) return unavailable();
  if (!action && !state.session)
    return page(
      200,
      '<h2>' +
        h(film.title) +
        '</h2><p>Expires ' +
        h(new Date(link.deadline).toUTCString()) +
        '. ' +
        (state.remaining === null ? 'Unlimited screenings.' : state.remaining + ' screenings remaining.') +
        ' You can resume an admitted screening for up to 24 hours before expiry.</p>' +
        (state.remaining === 0 ? '' : form('start', '', 'Play film'))
    );
  if (!state.session) return unavailable();
  const { film: media } = await connection(
    { id: film.id, revision: film.revision, owner: link.owner, type: 'screener' },
    true
  );
  const current = () => access()?.session === state.session;
  if (!current()) return unavailable();
  const tracks = [...media.subtitleTracks, ...(media.uploadedSubtitles?.list() || [])];
  const bitmap = new URL(req.url, origin).searchParams.get('subtitle') || '';
  if (bitmap && !media.subtitleTracks.some((t) => t.format === 'bitmap' && t.id === bitmap))
    return unavailable();
  if (!action) {
    const pictures = media.subtitleTracks.filter((t) => t.format === 'bitmap');
    const selector = pictures.length
      ? '<form method="get"><label>Picture subtitles <select name="subtitle"><option value="">Off</option>' +
        pictures
          .map(
            (t) =>
              '<option value="' +
              h(t.id) +
              '"' +
              (t.id === bitmap ? ' selected' : '') +
              '>' +
              h(t.label) +
              '</option>'
          )
          .join('') +
        '</select></label><button>Apply subtitles</button></form>'
      : '';
    return page(
      200,
      '<h2>' +
        h(film.title) +
        '</h2><video controls autoplay playsinline preload="none" data-duration="' +
        media.duration +
        '" data-session="' +
        h(state.session) +
        '" data-subtitle="' +
        h(bitmap) +
        '">' +
        tracks
          .filter((t) => t.format === 'text')
          .map(
            (t) =>
              '<track kind="' +
              (t.kind === 'captions' ? 'captions' : 'subtitles') +
              '" srclang="' +
              h(t.language || 'und') +
              '" label="' +
              h(t.label) +
              '" src="captions/' +
              encodeURIComponent(t.id) +
              '.vtt">'
          )
          .join('') +
        '</video>' +
        selector +
        '<p role="status"></p><script src="/hls.js"></script><script type="module" src="/screener.js"></script>'
    );
  }
  const key = Buffer.from(store.screeningMediaKey(link.id, state.session), 'hex');
  if (action === 'index.m3u8')
    return respond(200, 'application/vnd.apple.mpegurl', playlist(media.segments, bitmap));
  if (action === 'key') return respond(200, 'application/octet-stream', key);
  const caption = /^captions\/([\w-]+)\.vtt$/.exec(action);
  if (caption && tracks.some((t) => t.format === 'text' && t.id === caption[1])) {
    const text = caption[1].startsWith('u-')
      ? media.uploadedSubtitles?.read(caption[1])
      : await media.subtitles(caption[1]);
    if (!text) return unavailable();
    return current() ? respond(200, 'text/vtt; charset=utf-8', text) : unavailable();
  }
  const segment = /^(\d{1,5})\.ts$/.exec(action);
  if (!segment || +segment[1] >= media.segments.length) return unavailable();
  const bytes = await media.segment(+segment[1], { subtitleId: bitmap || undefined });
  return current() ? respond(200, 'video/mp2t', encrypt(bytes, key, +segment[1])) : unavailable();
}
