import { canonical, discoveryFile } from '../src/public-discovery.js';
import { footerPage } from '../src/footer-pages.js';
import playerTemplate from '../public/player.html';
import movieSizes from '../.local/worker-assets/movie-sizes.json' with { type: 'json' };
import { examplePath } from '../src/example-checkout.js';
import { editorPosterFrame, editorPosterHeaders, exampleHeaders, examplePlayer } from '../src/player-page.js';
import { rangeFor } from '../src/http-range.js';
import { filmmakerSettings, filmmakerDashboard, workspaceCsp, settingsCsp, dashboardCsp } from '../src/filmmaker-pages.js';
import { stripeSetupConfiguration } from '../src/setup-stripe.js';
import { exampleMedia, workspaceAssets } from '../src/workspace-assets.js';
import { filmmakerHome } from '../src/filmmaker-home.js';
import { verifyTurnstile } from '@dustwave/worker-core/turnstile';
import { readBoundedText } from '@dustwave/worker-core/response-body';
import { accessPage, accessPath, handleAccess, headerSession, readSessionCookie, sessionCookie, signInPath, signUpPath } from '../src/workspace-access.js';
import { headerSessionPath, workspacePage } from '../src/workspace-page.js';
import { agreementForPath } from '../src/filmmaker-agreement.js';
import { canImportVimeo, renderFilmmakerFaq } from '../src/filmmaker-help.js';
import { liveSalesTerritory } from '../src/marketplace-checkout.js';
import { streamSender } from '../src/stream-email.js';
import { escapeHtml } from '../src/film-embed.js';
import { renderPlatformDashboard } from '../src/setup-view.js';

const csp =
  "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'self'; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const serviceNotice = 'Only account access is available right now. Uploads, screenings and sales are unavailable.';
export const hostedViewerOrigin = 'https://watch.streamyourfilm.com';
const privatePages = new Set(['/setup/admin', '/setup/dashboard', '/setup/settings']);

// Some asset bindings return the entire file for a byte-range request. Safari
// starts video playback with a two-byte probe. Stream only the requested bytes of the fixed homepage movies.
async function homeMovie(request, assets, size) {
  const asset = await assets.fetch(request);
  const range = request.headers.get('Range');
  if (request.method !== 'GET' || asset.status !== 200 || !range) return asset;
  const validator = request.headers.get('If-Range');
  if (validator && validator !== asset.headers.get('ETag') && validator !== asset.headers.get('Last-Modified')) return asset;
  const bounds = rangeFor(range, size);
  if (!bounds) {
    await asset.body.cancel();
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }
  const [start, end] = bounds;
  const length = end - start + 1;
  const headers = new Headers(asset.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(length));
  const stream = new FixedLengthStream(length);
  const source = asset.body.getReader();
  const target = stream.writable.getWriter();
  async function copyRange() {
    try {
      let position = 0;
      while (position <= end) {
        const {value, done} = await source.read();
        if (done) throw Error('Incomplete movie');
        const next = position + value.byteLength;
        if (next > start) await target.write(value.subarray(Math.max(0, start - position), end + 1 - position));
        position = next;
      }
      await target.close();
    } catch (error) { await target.abort(error); }
    finally { await source.cancel(); }
  }
  void copyRange();
  return new Response(stream.readable, { status: 206, headers });
}

// Static files bypass both Durable Objects. Account pages run beside their SQLite data.
export function routeWorkspace(request, env, { signupOnly = false } = {}) {
  const url = new URL(request.url);
  if (url.origin !== env.STREAM_PUBLIC_ORIGIN) return new Response('Unknown host.', { status: 404 });
  const path = url.pathname;
  const read = request.method === 'GET' || request.method === 'HEAD';
  const file = read && discoveryFile(path);
  if (file) return new Response(request.method === 'HEAD' ? null : file.body, {
    headers: { 'Content-Type':file.type, 'X-Content-Type-Options':'nosniff', 'Cache-Control':'public, max-age=3600' }
  });
  if (read && Object.hasOwn(workspaceAssets, path)) {
    return Object.hasOwn(exampleMedia, path) ? homeMovie(request, env.ASSETS, movieSizes[path]) : env.ASSETS.fetch(request);
  }
  if (read && path === '/poster-frame') return new Response(request.method === 'HEAD' ? null : editorPosterFrame(playerTemplate, {
    mode: 'live', payable: true, checkout: {salesTerritory: liveSalesTerritory(env.STREAM_SALES_TERRITORIES)}, recovery: Boolean(streamSender(env))
  }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...editorPosterHeaders }
  });
  if (read && path === examplePath) return new Response(request.method === 'HEAD' ? null : examplePlayer(playerTemplate), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', ...exampleHeaders }
  });
  const page = read && (privatePages.has(path) || agreementForPath(path) ||
    canonical(path) || ['/setup', '/setup/home', headerSessionPath, '/setup/faq', '/setup/admin/faq'].includes(path));
  const signOut = request.method === 'POST' && (path === '/setup/sign-out' || path === '/setup/admin/sign-out');
  if (signupOnly || page || signOut || accessPath(path)) return env.STREAM_STORE.getByName('pilot-live').workspace(request);
}

export async function workspaceResponse(
  request,
  env,
  ctx,
  store,
  { verifyChallenge = verifyTurnstile, mailFetch = fetch } = {}
) {
  const url = new URL(request.url);
  const origin = env.STREAM_PUBLIC_ORIGIN;
  if (url.origin !== origin) return new Response('Unknown host.', { status: 404 });
  const { pathname: path } = url;
  const get = ['GET', 'HEAD'].includes(request.method);
  if (get && path === headerSessionPath) {
    return new Response(request.method === 'HEAD' ? null : JSON.stringify(headerSession(store, request.headers.get('cookie'), true)), {
      headers: {'Content-Type':'application/json', 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff',
        'Cross-Origin-Resource-Policy':'same-origin', 'X-Robots-Tag':'noindex'}
    });
  }
  const admins = path === '/setup/admin' || path.startsWith('/setup/admin/');
  const vimeoAvailable = env.STREAM_WORKSPACE_PHASE === 'full' && canImportVimeo(env);
  const audience = admins ? 'admin' : 'filmmaker';
  const base = admins ? '/setup/admin' : '/setup';
  const cookie = (value, age) => sessionCookie(value, age, audience, true);
  const id = readSessionCookie(request.headers.get('cookie'), audience, true);
  const session = store.session(id, audience);
  const response = (status, content, extra = {}) =>
    new Response(request.method === 'HEAD' ? null : content, {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Robots-Tag': get && status === 200 && canonical(path) === origin + path ? 'index, follow' : 'noindex',
        ...extra
      }
    });
  const footerContent = get && footerPage(path, 'live');
  if (footerContent) return response(200, footerContent);
  const redirect = (path, headers) => response(303, '', { Location: path, ...headers });
  const reject = (status, msg) => response(status, msg, { 'Content-Type': 'text/plain; charset=utf-8' });
  const formData = async () => {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
      throw Error('Invalid form.');
    const data = new URLSearchParams(await readBoundedText(request, 8192));
    if (new Set(data.keys()).size !== data.size) throw Error('Duplicate form fields.');
    return Object.fromEntries(data);
  };
  if (request.method === 'POST' && request.headers.get('origin') !== origin)
    return reject(403, 'Open the form on Stream.');
  if (get && ['/faq', '/setup/faq', '/setup/admin/faq'].includes(path)) {
    return response(
      200,
      workspacePage('FAQ', path === '/faq' ? null : session?.csrf, renderFilmmakerFaq('live', env.STREAM_WORKSPACE_PHASE === 'full' ? liveSalesTerritory(env.STREAM_SALES_TERRITORIES) : 'closed', vimeoAvailable), { faq: true, admin: admins, publicPath: path })
    );
  }
  const edition = agreementForPath(path);
  if (get && edition)
    return response(
      200,
      workspacePage('Filmmaker agreement', session?.csrf, edition.render(), { reference: true })
    );
  const from = streamSender(env);
  const testWidget = [env.STREAM_TURNSTILE_SITE_KEY, env.STREAM_TURNSTILE_SECRET_KEY].some((value) =>
    /^[123]x0{10,}/.test(value || '')
  );
  const siteKey = !testWidget && from && env.STREAM_TURNSTILE_SECRET_KEY && env.STREAM_TURNSTILE_SITE_KEY;
  const signup = accessPath(path) === signUpPath;
  const showAccess = (status, message, error) =>
    response(status, accessPage({ signup, siteKey, message, error, mode: 'live', serviceNotice: env.STREAM_WORKSPACE_PHASE === 'full' ? '' : serviceNotice }));
  if (get && path === '/') return response(200, filmmakerHome(vimeoAvailable), {
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; frame-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  });
  if (get && path === '/setup' && env.STREAM_WORKSPACE_PHASE === 'full') return redirect(session ? '/setup/settings' : '/setup/home');
  if (get && ['/setup/home', '/setup'].includes(path))
    return redirect(session ? '/setup/dashboard' : '/');
  if (accessPath(path))
    return handleAccess({
      path,
      method: request.method,
      get,
      origin,
      env,
      store,
      mode: 'live',
      siteKey,
      from,
      showAccess,
      redirect,
      reject,
      formData,
      verifyChallenge,
      mailFetch,
      queue: (task) => ctx.waitUntil(task)
    });
  if (path === base + '/sign-out' && request.method === 'POST') {
    let form;
    try {
      form = await formData();
    } catch {
      return reject(400, 'Use the sign-out form.');
    }
    if (!session || session.csrf !== form.csrf) return reject(403, 'Open the sign-out form on Stream.');
    store.signOut(id);
    return redirect(signInPath, { 'Set-Cookie': cookie('', 0) });
  }
  if (get && privatePages.has(path)) {
    const full = env.STREAM_WORKSPACE_PHASE === 'full';
    const analytics = full && request.headers.has('X-Stream-Analytics');
    if (analytics && (!session || request.headers.get('X-Stream-Analytics') !== session.csrf)) return reject(401, 'Sign in again.');
    if (!session) return redirect(signInPath);
    const headers = { 'Referrer-Policy': 'strict-origin', 'Content-Security-Policy': workspaceCsp };
    if (admins) {
      const report = store.platformReport(url.searchParams.get('maker'), Number(url.searchParams.get('page') || 1), url.searchParams.get('sort'));
      if (!report) return reject(404, 'Filmmaker unavailable.');
      const markup = renderPlatformDashboard(session.csrf, report, analytics, full ? 'live' : 'signup');
      return response(200, markup, { ...headers, 'Content-Security-Policy': workspaceCsp + "; connect-src 'self'",
        ...(analytics && { 'X-Stream-Analytics': '1' }) });
    }
    const dashboard = path === '/setup/dashboard';
    if (full) {
      headers['Content-Security-Policy'] = dashboard ? dashboardCsp(hostedViewerOrigin) : settingsCsp;
      if (dashboard && analytics) headers['X-Stream-Analytics'] = '1';
      if (request.method === 'HEAD') return response(200, null, headers);
      const markup = dashboard
        ? filmmakerDashboard({ store, session, vimeoAvailable, searchParams: url.searchParams, viewer: hostedViewerOrigin, metricsOnly: analytics })
        : filmmakerSettings({ store, session, env, path, searchParams: url.searchParams,
          provider: stripeSetupConfiguration(env, origin, 'live'), salesTerritory: liveSalesTerritory(env.STREAM_SALES_TERRITORIES) });
      return response(200, markup, headers);
    }
    const heading = dashboard ? 'Dashboard' : 'Settings';
    return response(
      200,
      workspacePage(
        heading,
        session.csrf,
        '<h1>' +
          heading +
          '</h1><p>Signed in as ' +
          escapeHtml(session.email) +
          '.</p><p>' + serviceNotice + '</p><p><a href="/faq">Read the filmmaker FAQ</a></p>',
        { dashboard }
      )
    );
  }
  return reject(404, 'Page unavailable.');
}
