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
  const [, token, routeAction] = route;
  const base = '/s/' + token + '/';
  let action = routeAction;
  const headers = {
    // Native form submissions need the origin. The private link path stays out of the referrer.
    'Referrer-Policy': 'strict-origin',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self' blob:; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  };
  const respond = (status, type, data, extra = {}) => send(status, type, data, { ...headers, ...extra });
  const redirect = () => respond(303, 'text/plain', '', { Location: base });
  const page = (status, inner) =>
    respond(
      status,
      'text/html; charset=utf-8',
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Private screening · Stream</title><link rel="stylesheet" href="/site-frame.css"><link rel="stylesheet" href="/filmmaker.css"><link rel="stylesheet" href="/filmmaker-dark.css" media="(prefers-color-scheme: dark)"></head><body><main class="setup-shell"><h1>Private screening</h1>' +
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
    ? '<label>Password <input name="password" type="password" autocomplete="current-password" required maxlength="200"></label>'
    : '';
  function unlock() {
    return page(
      200,
      link.restricted
        ? form(
            'request',
            password + '<label>Invited email <input name="email" type="email" autocomplete="email" required></label>',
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
  const isProgram = link.film.startsWith('p-');
  const program = isProgram && state && store.screeningProgramVersion(link.owner, link.film, link.revision);
  if (isProgram && state && !program) return unavailable();
  const item = /^item\/(0|[1-9]\d{0,2})\/(.*)$/.exec(action);
  const index = item && Number(item[1]);
  const member = item && program?.lineup?.[index];
  if (item) {
    if (!member || !state.session || (req.method === 'POST' && item[2] !== 'progress')) return unavailable();
    action = item[2];
  }
  if (req.method === 'POST') {
    if (req.headers.origin !== origin) return respond(403, 'text/plain', 'Open the form on Stream.');
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded')
      return respond(415, 'text/plain', 'Use the screening form.');
    const data = new URLSearchParams((await body(req, 16384)).toString());
    if (new Set(data.keys()).size !== data.size) return respond(400, 'text/plain', 'Duplicate form fields.');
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
                'Go back to the screening in the same browser and enter this code. It expires in 15 minutes.\n\n' + code
            }
          });
          await response.body?.cancel();
          if (!response.ok) return page(503, '<p>Email delivery is temporarily unavailable.</p>');
        }
        return page(
          200,
          '<p>If this address is invited, a verification code is on its way. Enter it here within 15 minutes.</p>' +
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
    if (state?.session && action === 'progress' && (!isProgram || member)) {
      if (data.get('session') !== state.session) return unavailable();
      store.recordAudience(
        link.owner,
        member ? link.film + '/' + member.id : link.film,
        link.revision,
        'screener',
        state.session,
        data.get('report'),
        state.verifiedRecipient
      );
      if (data.get('ended') === '1' && (!program || index === program.lineup.length - 1)) store.finishScreening(link.id, device, state.session);
      return respond(204, 'text/plain', '');
    }
    return unavailable();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD')
    return respond(405, 'text/plain', 'Use the screening link.');
  if (!state) return !action ? unlock() : unavailable();
  const film = member || (!program && store.screenerVersion(link.owner, link.film, link.revision));
  if (!film && !program) return unavailable();
  if (!action && !state.session)
    return page(
      200,
      '<h2>' +
        h(program ? program.title : film.title) +
        '</h2><p>Expires ' +
        h(new Date(link.deadline).toUTCString()) +
        '. ' +
        (state.remaining === null ? 'Unlimited screenings.' : state.remaining === 1 ? '1 screening remaining.' : state.remaining + ' screenings remaining.') +
        ' Once you start, you can pick up where you left off in this browser for up to 24 hours, as long as the link still works.</p>' +
        (state.remaining === 0 ? '' : form('start', '', program ? 'Play program' : 'Play film'))
    );
  if (!state.session) return unavailable();
  if (program && !member) {
    if (action) return unavailable();
    return respond(303, 'text/plain', '', { Location: base + 'item/' + state.member + '/' });
  }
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
    if (member) store.screenProgramMember(link.id, device, state.session, index);
    const lineup = program ? '<nav aria-label="Screening order"><ol>' + program.lineup.map((entry, i) =>
      '<li><a href="' + base + 'item/' + i + '/"' + (i === index ? ' aria-current="page"' : '') + '>' + h(entry.title) + '</a></li>').join('') + '</ol></nav>' : '';
    const next = program && index + 1 < program.lineup.length ? '../' + (index + 1) + '/' : '';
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
        h(program ? program.title : film.title) +
        '</h2>' + (member ? '<p>' + (index + 1) + ' of ' + program.lineup.length + ' · ' + h(member.title) + '</p>' : '') + '<video aria-label="' + h(film.title) + '" controls autoplay playsinline preload="none" data-home="' + h(base) +
        '" data-member="' + h(member?.id || '') + '" data-next="' + h(next) + '" data-duration="' +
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
        selector + lineup +
        '<p role="status"></p><script src="/hls.js"></script><script type="module" src="/screener.js"></script>'
    );
  }
  const key = Buffer.from(store.screeningMediaKey(link.id, member ? state.session + '/' + member.id : state.session), 'hex');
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
