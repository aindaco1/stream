import { createSessionCookie, readSessionCookie } from '@dustwave/worker-core/session-security';
import { validBrowserKey, verifyBrowserProof } from '@dustwave/worker-core/browser-proof';
import { randomToken } from '@dustwave/worker-core/crypto';
import { randomBytes } from 'node:crypto';
import { escapeHtml as h } from './film-embed.js';
import { passwordMatches } from './screening-links.js';
import { streamSender, sendStreamEmail, screeningEmail, mailbox } from './stream-email.js';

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
  if (!['GET','HEAD','POST'].includes(req.method)) return respond(405, 'text/plain', 'Use the screening link.');
  const link = store.screeningLink(token, req.method === 'POST' && action === 'forget');
  if (!link) return unavailable();
  if (action === undefined) return redirect();
  const password = link.password
    ? '<label>Password <input name="password" type="password" autocomplete="current-password" required maxlength="200"></label>'
    : '';
  const browserScript = `<script src="/screen-access.js" data-home="${base}" data-link="${link.id}" data-expires="${link.deadline}" defer></script>`;
  const enrollment = '<input type="hidden" name="publicKey">';
  const invitation = action === 'invite' && link.restricted;
  const retry = '<a href="./">Request a new link</a>';
  const invalidLink = () => page(403,
    '<p>This link didn’t work. Open the latest email in the browser where you requested it. Links work once and expire after 15 minutes.</p>' + retry);
  // A visit from webmail may omit the Strict cookie. Preserve it for the same-origin
  // POST. An email preview must never replace the device or redeem the link.
  if ((invitation || action === 'verify' && link.restricted) && (req.method === 'GET' || req.method === 'HEAD'))
    return page(200, `<p data-request-link>Open the link in your email to continue. ${invitation ? '' : retry}</p>
      <p role="status" data-email-sign-in hidden>Opening your screening…</p>
      <form action="${base}${action}" method="post" data-exchange="magic-link" hidden>
        <input type="hidden" name="code">${enrollment}
        ${invitation && password ? '<p>Enter the password from your invitation.</p>' + password + '<button>Open screening</button>' : ''}
      </form>
      ${browserScript}<script src="/sign-in.js" defer></script>`);
  const cookie = 'stream_screen';
  let device = readSessionCookie(req.headers.cookie, cookie);
  if (device === null) return unavailable();
  const renewCookie = () => {
    headers['Set-Cookie'] = createSessionCookie(cookie, device, {
      path: base, requestUrl: origin, sameSite: 'Strict',
      maxAgeSeconds: Math.max(0, Math.ceil((link.deadline - Date.now()) / 1000))
    });
  };
  const enter = () => {
    renewCookie();
    return redirect();
  };
  // A cookie supplied before authentication never becomes the access credential.
  async function verify(code, publicKey) {
    if (!await validBrowserKey(publicKey)) return false;
    const next = randomToken();
    if (!store.verifyScreeningDevice(link.id, device, code, invitation, next, publicKey)) return false;
    device = next;
    return true;
  }
  const newDevice = !/^[\w-]{43}$/.test(device || '');
  if (newDevice) {
    if (action === 'verify' && link.restricted) return invalidLink();
    if (!invitation && (action || req.method !== 'GET')) return respond(403, 'text/plain', 'Open the screening link again.');
    device = randomToken();
    if (!invitation) {
      store.screeningVisit(link.id);
      renewCookie();
    }
  }
  const form = (name, fields, button) =>
    '<form action="' +
    base +
    name +
    '" method="post">' +
    (['invite', 'unlock'].includes(name) ? browserScript + enrollment : '') +
    fields +
    '<button>' +
    h(button) +
    '</button></form>';
  function unlock() {
    if (link.restricted && store.usesInvitations(link.id))
      return page(200, '<p>Open the personal link in your invitation email to watch.</p>');
    return page(
      200,
      link.restricted
        ? '<p class="screening-notice">The filmmaker will see your viewing progress next to your email address when you watch.</p>' +
          form(
            'request',
            password + '<label>Invited email <input name="email" type="email" autocomplete="email" maxlength="254" required></label>',
            'Email me a link'
          )
        : form('unlock', password, 'Open screening')
    );
  }
  if (req.method === 'GET' && !action && new URL(req.url, origin).searchParams.has('reopen')) return unlock();
  const access = () => store.screeningAccess(link.id, device);
  const state = store.screeningAccess(link.id, device, req.method === 'POST' && (!action || action.endsWith('/')));
  if (state?.renewCookie) renewCookie();
  const isProgram = link.film.startsWith('p-');
  const program = isProgram && state && store.screeningProgramVersion(link.owner, link.film, link.revision);
  if (isProgram && state && !program) return unavailable();
  const item = /^item\/(0|[1-9]\d{0,2})\/(.*)$/.exec(action);
  const index = item && Number(item[1]);
  const member = item && program?.lineup?.[index];
  if (item) {
    if (!member || !state.session || (req.method === 'POST' && !['', 'progress', 'finish'].includes(item[2]))) return unavailable();
    action = item[2];
  }
  let data;
  if (req.method === 'POST') {
    if (req.headers.origin !== origin) return respond(403, 'text/plain', 'Open the form on Stream.');
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded')
      return respond(415, 'text/plain', 'Use the screening form.');
    data = new URLSearchParams((await body(req, 16384)).toString());
    if (new Set(data.keys()).size !== data.size) return respond(400, 'text/plain', 'Duplicate form fields.');
  }
  // A cookie identifies the enrollment. Only a fresh proof can open a page
  // containing the separate start, deletion, progress or media credentials.
  if (!action && state?.publicKey) {
    if (!data) {
      const challenge = store.screeningProof(link.id, device, req.url);
      return page(200, `<p role="status">Opening your screening…</p><noscript>Turn on JavaScript to return to your screening.</noscript>
        <form method="post" data-resume hidden><input type="hidden" name="challenge" value="${challenge}">
        <input type="hidden" name="signature"></form>${browserScript}`);
    }
    const challenge = data.get('challenge');
    if (!await verifyBrowserProof(state.publicKey, challenge, data.get('signature')) ||
        !store.consumeScreeningProof(link.id, device, req.url, challenge) || access()?.publicKey !== state.publicKey)
      return page(403, `<p>We couldn’t check this browser. <a href="${base}">Try again</a> or reopen your invitation.</p>`);
  } else if (data) {
    if (invitation) {
      const code = data.get('code') || '';
      if (!/^[\w-]{43}$/.test(code)) return unavailable();
      if (link.password) {
        const allowed = store.screeningAttempt(link.id, code);
        if (allowed === null) return unavailable();
        if (!allowed) return page(429, '<p>Please wait a minute, then reopen your invitation.</p>');
        if (!(await passwordMatches(data.get('password'), link.password)))
          return page(403, '<p>That password didn’t match. Check your invitation and try again.</p>' +
            form('invite', '<input type="hidden" name="code" value="' + code + '">' + password, 'Open screening'));
      }
      if (!await verify(code, data.get('publicKey'))) return unavailable();
      if (newDevice) store.screeningVisit(link.id);
      return enter();
    }
    if (['request', 'unlock', 'verify'].includes(action)) {
      if (link.restricted && store.usesInvitations(link.id)) return unavailable();
      if (!store.screeningAttempt(link.id))
        return respond(429, 'text/plain', 'Please try again in a minute.');
      if (action === 'verify') {
        if (!link.restricted || !await verify(data.get('code') || '', data.get('publicKey')))
          return invalidLink();
        return enter();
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
              ...screeningEmail(origin + base + 'verify#magic-link=' + code)
            }
          });
          await response.body?.cancel();
          if (!response.ok) return page(503, '<p>Email delivery is temporarily unavailable.</p>');
        }
        return page(
          200,
          '<h2>Check your inbox</h2><p>If you’re on the guest list, we’ll email you a link. Open it in this browser within 15 minutes.</p>' + retry
        );
      }
      if (action === 'unlock' && !link.restricted && await verify('', data.get('publicKey')))
        return enter();
      return unavailable();
    }
    if (action === 'forget') {
      if (data.get('confirm') !== 'delete') return page(400, '<p>Confirm you want to delete your progress first.</p>');
      if (!store.forgetScreeningProgress(link.id, device, data.get('deletionKey'))) return unavailable();
      return redirect();
    }
    if (action === 'start') {
      if (!state?.publicKey || data.get('startKey') !== state.startKey) return respond(403, 'text/plain', 'Open the screening link again.');
      return store.admitScreening(link.id, device)
        ? enter()
        : page(403, '<p>No screening is available. Contact the sender.</p>');
    }
    if (state?.publicKey && state.session && ['progress', 'finish'].includes(action) && (!isProgram || member)) {
      if (data.get('session') !== state.session || access()?.session !== state.session) return unavailable();
      if (action === 'progress') store.recordAudience(
        link.owner,
        member ? link.film + '/' + member.id : link.film,
        link.revision,
        'screener',
        state.session,
        data.get('report'),
        state.verifiedRecipient,
        !link.restricted || state.sharing ? { link: link.id, device, film: member?.id || link.film, revision: member?.revision || link.revision } : undefined
      );
      // Older players send the end signal with their final progress sample.
      if ((action === 'finish' || data.get('ended') === '1') && (!program || index === program.lineup.length - 1))
        store.finishScreening(link.id, device, state.session);
      return respond(204, 'text/plain', '');
    }
    return unavailable();
  }
  if (!state?.publicKey) return !action ? unlock() : unavailable();
  if (action) {
    // Native HLS follows relative key and segment URLs. Bind their directory
    // to this admission without exposing the session ID in the URL.
    if (!state.mediaPath || !action.startsWith(state.mediaPath)) return unavailable();
    action = action.slice(state.mediaPath.length);
    if (!action) return unavailable();
  }
  const film = member || (!program && store.screenerVersion(link.owner, link.film, link.revision));
  if (!film && !program) return unavailable();
  const forget = state.deletionKey ? `<details><summary>Viewing privacy</summary>
    <form action="${base}forget" method="post">
    <input type="hidden" name="deletionKey" value="${state.deletionKey}">
    <p class="screening-notice">You can delete the viewing history the filmmaker sees next to your email for this invitation. This won’t restore any screenings you’ve used. If you just want to take a break, pause the video or close this tab.</p>
    <label><input type="checkbox" name="confirm" value="delete" required>I understand that deleting my progress ends this screening on all my devices.</label>
    <button class="secondary">Delete my progress</button></form></details>` : '';
  const notice = link.restricted ? `<p class="screening-notice">When you press Play, the filmmaker will see your email and that you got access. Once you start watching, we share how much of ${program ? 'each film' : 'the film'} you watch, the date you last watched and how many screenings you start. We keep this progress for up to 30 days. <a href="/privacy">Privacy policy</a></p>`
    : '<p class="screening-notice">The filmmaker sees viewing totals for this link, including watch time and completion. We don’t ask for your email. <a href="/privacy">Privacy policy</a></p>';
  if (!action && !state.session)
    return page(
      200,
      '<h2>' +
        h(program ? program.title : film.title) +
        '</h2><p>Expires ' +
        h(new Date(link.deadline).toUTCString()) +
        '. ' +
        (state.remaining === null ? 'Unlimited screenings.' : state.remaining === 1 ? '1 screening remaining.' : state.remaining + ' screenings remaining.') +
        (state.remaining === 0 ? '' : ' Bookmark this page to pick up where you left off in this browser until the link expires. Resuming won’t use another screening.') + '</p>' +
        (link.watermark ? (link.restricted
          ? '<p>A watermark will appear briefly each minute. The filmmaker can match the code to your invitation. Your email stays off screen.</p>'
          : '<p>A watermark will appear briefly each minute. Everyone using this link sees the same code.</p>') : '') +
        (state.remaining === 0 ? '' : form('start', '<input type="hidden" name="startKey" value="' + state.startKey + '">' + notice, (program ? 'Play program' : 'Play film') + (link.restricted ? ' and share progress' : ''))) + forget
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
        '" data-media="' + state.mediaPath + '" data-deadline="' + link.deadline + '" data-session="' +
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
              '" src="' + state.mediaPath + 'captions/' +
              encodeURIComponent(t.id) +
              '.vtt">'
          )
          .join('') +
        '</video>' +
        selector + lineup + '<p role="status"></p>' + forget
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
  const bytes = await media.segment(+segment[1], { subtitleId: bitmap || undefined, watermark: state.watermarkCode });
  return current() ? respond(200, 'video/mp2t', encrypt(bytes, key, +segment[1])) : unavailable();
}
