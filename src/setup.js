import { detailsUrl, filmTabUrl, screeningIssue } from './film-workspace.js';
import { vimeoRunner } from './vimeo-import.js';
import { vimeoWorkspace } from './vimeo-workspace.js';
import { createScreeningLink, InvitationError } from './screening-links.js';
import { footerPage } from './footer-pages.js';
import { filmmakerHome } from './filmmaker-home.js';
import { headerSessionPath } from './workspace-page.js';
import { workspaceScripts } from './workspace-assets.js';
import { filmmakerSettings, filmmakerDashboard, workspaceCsp as csp, settingsCsp, dashboardCsp } from './filmmaker-pages.js';
import { staticAsset } from './static-asset.js';
import { accessPage, accessPath, handleAccess, headerSession, readSessionCookie, sessionCookie, signInPath, signUpPath } from './workspace-access.js';
import { verifyTurnstile } from '@dustwave/worker-core/turnstile';
import { streamSender } from './stream-email.js';
import { agreementForPath } from './filmmaker-agreement.js';
import { canImportVimeo, renderFilmmakerFaq } from './filmmaker-help.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localPreviewPort } from './config.js';
import { stripeMode } from './stripe-mode.js';
import { operatorDirectory } from './operator.js';
import { openFilm } from './media.js';
import { filmPrices, priceFromInput, maxPreviewSeconds, previewSeconds, savedPreviewSeconds, rentalHours } from './prices.js';
import { createPublicFilms } from './public-films.js';
import { createThumbnails, maxThumbnailBytes, ThumbnailError } from './thumbnails.js';
import { safeVtt } from './media-compat.js';
import { readSrt, subtitleEdits, subtitleInfo, maxSrtBytes } from './film-subtitles.js';
import { subtitleAnchor } from './subtitle-editor.js';
import { createFilmUploads, FilmUploadError, UPLOAD_PART_BYTES } from './film-upload.js';
import { centerFrame } from './thumbnail-frame.js';
import { verifyUploadAccess } from './r2-write.js';
import { checkR2Bucket, createR2Source } from './source.js';
import { createReportingHandler, refreshDueReports, reportingPath, reportingCallback } from './cloudflare-reporting.js';
import { guidedBucketForm, parseR2BucketUrl, R2SetupError } from './setup-r2.js';
import { openRuntimeStore } from './runtime-store.js';
import { bucketSelection, isBucketFileKey, listBucketVideos } from './bucket-videos.js';
import { isProgramId, validRights } from './program-store.js';
import { programRights, renderPrivateProgram, submittedLineup } from './program-editor.js';
import { closedSalesMonth, monthlySales, startMonthlySales } from './monthly-sales.js';
import { monthlySalesCsv, monthlySalesPage } from './monthly-sales-view.js';
import { newMexicoReport } from './nm-tax-report.js';
import { reviewTaxFee } from './stripe-live-operations.js';
import { createViewerCheckout } from './viewer-checkout.js';
import { createStripeSetup, StripeSetupError } from './setup-stripe.js';
import { creditProblem, escapeHtml, infoFields, posterChoice, selectedFields } from './film-embed.js';
import { filmSection, renderBucketAccess, renderPlatformDashboard, watermarkLookupPage, renderStripeCountryForm, renderStripeReset, workspacePage } from './setup-view.js';

const commonHeaders = { 'Content-Security-Policy': csp, 'Referrer-Policy': 'strict-origin', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex' };
const previewPattern = /^\/setup\/preview\/([fp]-[a-f0-9-]{36})(\/(?:clip\.mp4|(u-[a-f0-9-]{36})\.vtt))?$/;
const callbackPattern = /^\/setup\/stripe\/(oauth|refresh|return)$/;
const rightsVersion = 'film-distribution-v2';
const rightsStatement = 'I own this film or have permission to distribute it through Stream.';

class SetupError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

async function formBytes(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new SetupError('The form is too large.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readForm(req, limit = 8192, repeatable = []) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw new SetupError('Use the setup form.', 415);
  const fields = new URLSearchParams((await formBytes(req,limit)).toString());
  const data = Object.fromEntries(fields);
  for (const name of repeatable) {
    if (fields.has(name)) data[name] = fields.getAll(name);
    fields.delete(name);
  }
  if ([...fields.keys()].length !== new Set(fields.keys()).size) throw new SetupError('Submit one value for each field.');
  return data;
}

function priceForm(data) {
  const prices = filmPrices({ rent: priceFromInput(data.rentPrice), buy: priceFromInput(data.buyPrice) });
  if (!prices) throw new SetupError('Enter USD prices from $0.50 to $999,999.99 with up to two decimal places, or leave an option blank.', 422);
  return prices;
}

function settingsForm(data, saved) {
  const read = (name, validate) => data[name] === undefined ? validate(saved[name]) :
    /^\d{1,3}$/.test(data[name]) ? validate(Number(data[name])) : null;
  const seconds = data.previewSeconds === undefined
    ? savedPreviewSeconds(saved.previewSeconds, saved.duration) : read('previewSeconds', previewSeconds);
  const hours = read('rentalHours', rentalHours);
  if (seconds === null || seconds > maxPreviewSeconds(saved.duration)) {
    throw new SetupError(`Choose 0 to ${maxPreviewSeconds(saved.duration)} whole seconds and leave at least one second after the preview.`, 422);
  }
  if (hours === null) throw new SetupError('Choose a rental duration from 1 to 720 whole hours.', 422);
  const prices = data.buyPrice === undefined && data.rentPrice === undefined ? filmPrices(saved.prices) : priceForm(data);
  if (!prices) throw new SetupError('Check the film prices.', 422);
  if (data.screenerWatermark !== undefined && !['on', 'off'].includes(data.screenerWatermark)) {
    throw new SetupError('Choose On or Off for the rental screener watermark.', 422);
  }
  const screenerWatermark = data.screenerWatermark === undefined ? saved.screenerWatermark === true : data.screenerWatermark === 'on';
  return { prices, previewSeconds: seconds, rentalHours: hours, screenerWatermark };
}

function viewerOrigin(env, origin) {
  const value = env.STREAM_VIEWER_ORIGIN || (new URL(origin).protocol === 'http:' ? 'http://127.0.0.1:8793' : origin);
  const url = new URL(value);
  if (url.origin !== value || !(url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('Invalid viewer origin.');
  return url.origin;
}

function bucketForm(data) {
  const { accountId = '', bucket = '', jurisdiction = 'default', accessKeyId = '', secretAccessKey = '' } = data;
  if (!/^[a-f0-9]{32}$/i.test(accountId.trim()) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket.trim()) ||
      !['default', 'eu', 'us', 'fedramp'].includes(jurisdiction)) throw new SetupError('Check the account ID, exact bucket name and jurisdiction in Cloudflare.');
  if (![accessKeyId, secretAccessKey].every(v => /^\S{8,256}$/.test(v.trim()))) throw new SetupError('Paste both values from the R2 token screen.');
  if (data.privateConfirmed !== 'yes') throw new SetupError('Confirm that the bucket is private and the token is limited to that bucket.');
  return { accountId: accountId.trim().toLowerCase(), bucket: bucket.trim(), jurisdiction, accessKeyId: accessKeyId.trim(), secretAccessKey: secretAccessKey.trim() };
}

export async function createSetup({
  env = process.env, directory = join(operatorDirectory(env), 'filmmakers'), stripe, viewerCheckout,
  sourceFor = createR2Source, checkBucket = checkR2Bucket, resolveBucket = guidedBucketForm, thumbnailFetch = fetch, uploadFetch = fetch, reportFetch = fetch, verifyChallenge = verifyTurnstile, mailFetch = fetch
} = {}) {
  const style = staticAsset('text/css', await readFile(new URL('../public/setup.css', import.meta.url)));
  const darkStyle = staticAsset('text/css', await readFile(new URL('../public/setup-dark.css', import.meta.url)));
  const scripts = new Map(await Promise.all(Object.entries(workspaceScripts).map(async ([route, source]) =>
    [route, staticAsset('text/javascript', await readFile(new URL(import.meta.resolve(source))))])));
  const from = streamSender(env);
  const siteKey = from && env.STREAM_TURNSTILE_SECRET_KEY && env.STREAM_TURNSTILE_SITE_KEY;
  const mode = stripeMode(env);
  const vimeoAvailable = canImportVimeo(env);
  if (mode === 'live') {
    const origin = value => {
      if (!value) throw new Error('Live Stream requires STREAM_PUBLIC_ORIGIN and STREAM_VIEWER_ORIGIN.');
      const url = new URL(value);
      if (url.origin !== value || url.protocol !== 'https:') throw new Error('Live origins must use HTTPS.');
      return url.origin;
    };
    if (origin(env.STREAM_PUBLIC_ORIGIN) === origin(env.STREAM_VIEWER_ORIGIN)) {
      throw new Error('Choose separate HTTPS origins for the workspace and viewer.');
    }
    if ([env.STREAM_TURNSTILE_SITE_KEY, env.STREAM_TURNSTILE_SECRET_KEY].some(key => /^[123]x0{10,}/.test(key ?? ''))) {
      throw new Error('Live signup requires a production Turnstile widget.');
    }
  }
  const store = openRuntimeStore(directory, mode);
  const thumbnails = createThumbnails(store, thumbnailFetch);
  const uploads = createFilmUploads(store, { fetchImpl: uploadFetch });
  const checkout = viewerCheckout ?? createViewerCheckout({store,env});
  const publications = createPublicFilms({ store, env, sourceFor });
  const reporting = createReportingHandler({ store, env, fetchImpl: reportFetch });
  // Hosted reports run in the scheduled Worker. Standalone workspaces use
  // the same persisted schedule without needing a viewer process.
  let checking;
  const reportTimer = process.env.STREAM_STORE_TRANSPORT !== 'durable-object' && setInterval(() => {
    checking ??= refreshDueReports(store, env, reportFetch)
      .catch(() => console.error('Storage reporting will retry.')).finally(() => { checking = undefined; });
  }, 60000).unref();
  const runImports=vimeoRunner(store,{fetchImpl:reportFetch,uploadFetch,sourceFor});
  const kickImports=()=>{void runImports().catch(()=>console.error('Vimeo transfer retry pending.'));};
  const busy = new Set();
  const activePreviews = new Map();

  async function inspect(owner, bucket, objectKey, expectedRevision, seconds = 10) {
    const film = await openFilm(sourceFor({ ...store.credentials(owner, bucket), objectKey }), { previewSeconds: seconds });
    try {
      if (expectedRevision && film.revision !== expectedRevision) throw new Error('The original changed.');
      if (seconds > maxPreviewSeconds(film.duration)) throw new SetupError(`Choose a free preview of up to ${maxPreviewSeconds(film.duration)} seconds, or set it to 0.`, 422);
      const preview = seconds ? await film.preview() : null;
      if (!seconds) await film.segment(0);
      return { probe: film.probe, revision: film.revision, duration: film.duration, extension: film.extension, unsupportedSubtitles: film.unsupportedSubtitleTracks.map(track => track.label), preview };
    } finally { film.close(); }
  }

  async function handle(req, { path, origin, send, sendMp4 }) {
    const { searchParams } = new URL(req.url, origin);
    const redirect = (to, extra = {}) => send(303, 'text/plain', '', { ...commonHeaders, ...extra, Location: to });
    const html = (status, markup, extra) => send(status, 'text/html; charset=utf-8', markup, { ...commonHeaders, ...extra });
    const reject = (status, message) => send(status, 'text/plain; charset=utf-8', message, commonHeaders);
    const method = req.method;
    const get = method === 'GET' || method === 'HEAD';
    if (get && path === '/setup/style.css') return style(req, send, commonHeaders);
    if (get && path === '/setup/dark.css') return darkStyle(req, send, commonHeaders);
    if (get && scripts.has(path)) return scripts.get(path)(req, send, commonHeaders);
    const secure = origin.startsWith('https:');
    if (get && path === headerSessionPath) {
      return send(200, 'application/json', JSON.stringify(headerSession(store, req.headers.cookie, secure)),
        {...commonHeaders, 'Cache-Control':'private, no-store', 'Cross-Origin-Resource-Policy':'same-origin'});
    }
    const admin = path === '/setup/admin' || path.startsWith('/setup/admin/');
    const audience = admin ? 'admin' : 'filmmaker';
    const basePath = admin ? '/setup/admin' : '/setup';
    const cookie = (value, age) => sessionCookie(value, age, audience, secure);
    const sessionId = readSessionCookie(req.headers.cookie, audience, secure);
    const session = store.session(sessionId, audience);
    const provider = stripe ?? createStripeSetup({ env, origin });
    const display = (status = 200, feedback) => html(status, filmmakerSettings({
      store, session, env, provider, salesTerritory: checkout.salesTerritory, path, searchParams, feedback
    }), { 'Content-Security-Policy': settingsCsp });
    if (method === 'POST' && req.headers.origin !== origin) return reject(403, 'Open the form in your Stream workspace.');
    const referenceHeaders = { 'Content-Security-Policy': csp + "; connect-src 'self'" };
    const footerContent = get && footerPage(path, mode);
    if (footerContent) return html(200, footerContent, referenceHeaders);
    if (get && path === '/') return html(200, filmmakerHome(vimeoAvailable), { 'Content-Security-Policy': referenceHeaders['Content-Security-Policy'] + "; frame-src 'self'" });
    if (get && (path === '/faq' || path === basePath + '/faq')) return html(200, workspacePage('FAQ', path === '/faq' ? null : session?.csrf, renderFilmmakerFaq(mode, checkout.salesTerritory, vimeoAvailable), { faq: true, admin, publicPath: path }), referenceHeaders);
    const edition = agreementForPath(path);
    if (get && edition) return html(200, workspacePage('Filmmaker agreement', session?.csrf, edition.render(), { reference: true }), referenceHeaders);
    const signup = accessPath(path) === signUpPath;
    const showAccess = (status, message = '', error = false) => html(status, accessPage({ message, signup, siteKey, error, mode }), siteKey ? {
      'Content-Security-Policy': csp.replace("script-src 'self'", "script-src 'self' https://challenges.cloudflare.com") +
        "; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com"
    } : referenceHeaders);
    if (get && path === '/setup/home') return redirect(session ? '/setup/dashboard' : '/');
    if (accessPath(path)) return handleAccess({path, method, get, origin, env, store, mode, siteKey, from,
      showAccess, redirect, reject, formData: () => readForm(req), verifyChallenge, mailFetch});
    const metricsOnly = get && req.headers['x-stream-analytics'] !== undefined;
    if (metricsOnly && (!session || req.headers['x-stream-analytics'] !== session.csrf)) return reject(401, 'Sign in again.');
    const metrics = markup => html(200, markup, {'X-Stream-Analytics':'1', 'Cache-Control':'no-store'});
    if (admin) {
      if (!session) return get ? redirect(signInPath) : reject(401, 'Sign in as a super admin.');
      if (get && path === basePath) {
        const report = store.platformReport(searchParams.get('maker'), Number(searchParams.get('page') || 1), searchParams.get('sort'), searchParams.get('rows'));
        if (!report) return reject(404, 'Filmmaker unavailable.');
        if (metricsOnly) return metrics(renderPlatformDashboard(session.csrf, report, true, mode));
        return html(200, renderPlatformDashboard(session.csrf, report, false, mode), {'Content-Security-Policy': csp + "; connect-src 'self'"});
      }
      if (path === basePath + '/watermark') {
        if (method !== 'POST') return reject(405,'Use the rental watermark form.');
        let form;
        try { form = await readForm(req); } catch { return reject(400,'Use the rental watermark form.'); }
        if (form.csrf !== session.csrf) return reject(403,'Reload the dashboard before looking up a rental.');
        const code = form.code?.trim().toUpperCase();
        if (!/^[0-9A-F]{8}$/.test(code ?? '')) return reject(400,'Enter the eight-character rental code.');
        const result = store.rentalsForReference(code);
        let customer;
        if (result.matches?.length === 1) {
          try { customer = await checkout.rentalCustomer(result.matches[0].orderId); }
          catch { /* Keep the verified local payment reference available during a provider outage. */ }
        }
        return html(200, watermarkLookupPage(session.csrf, code, result, customer),
          {'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer'});
      }
      if (mode === 'live' && path === basePath + '/monthly-sales') {
        const headers = {'Cache-Control':'private, no-store'};
        const key = env.STRIPE_CONNECT_SECRET_KEY;
        let month = searchParams.get('month');
        if (method === 'POST') {
          const form = await readForm(req);
          if (form.csrf !== session.csrf) return reject(403,'Reload the dashboard before requesting a report.');
          month = form.month;
        } else if (!get) return reject(405,'Use the monthly sales form.');
        try { closedSalesMonth(month); } catch (error) { return reject(400,error.message); }
        try {
          if (method === 'POST') {
            const run = await startMonthlySales(key,month,reportFetch);
            return redirect(path + '?' + new URLSearchParams({month,run}),headers);
          }
          const run = searchParams.get('run');
          const rows = await monthlySales(store,key,await checkout.platformId(),month,run,reportFetch);
          if (rows && searchParams.get('format') === 'csv') return send(200,'text/csv; charset=utf-8',monthlySalesCsv(rows,month),
            {...commonHeaders,...headers,'Content-Disposition':'attachment; filename="stream-sales-' + month + '.csv"'});
          return html(rows ? 200 : 202,monthlySalesPage(session.csrf,month,run,rows),headers);
        } catch (error) { return reject(502,error.message); }
      }
      if (mode === 'live' && get && path === basePath + '/new-mexico.csv') {
        const month = searchParams.get('month');
        if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return reject(400,'Choose a valid reporting month.');
        return send(200,'text/csv; charset=utf-8',newMexicoReport(store,month),{...commonHeaders,
          'Cache-Control':'no-store','Content-Disposition':'attachment; filename="stream-nm-' + month + '.csv"'});
      }
      if (mode === 'live' && path === basePath + '/tax-fees') {
        if (get) {
          const platform = await checkout.platformId();
          const overdue = searchParams.get('overdue') === '1' ? store.overdueFeeTransfers(platform) : null;
          const pending = overdue ? overdue.filter(row => row.taxBasicFeeCents === null && row.cardProcessingCents !== null) : store.pendingTaxFees(platform);
          const cardFees = overdue?.filter(row => row.cardProcessingCents === null) ?? [];
          const cardReview = cardFees.length ? '<h2>Pending card fees</h2><ul>' + cardFees.map(row =>
            '<li><a href="https://dashboard.stripe.com/payments/' + encodeURIComponent(row.intentId) + '">Review ' +
            escapeHtml(row.chargeId) + ' in Stripe</a></li>').join('') + '</ul>' : '';
          const options = pending.slice(0,100).map(row =>
            '<option value="' + escapeHtml(row.chargeId) + '">' + escapeHtml(row.chargeId) + ' · ' +
            new Date(row.paidAt * 1000).toISOString().slice(0,10) + '</option>').join('');
          const form = options ? `<form method="post" class="film-form">
            <input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">
            <label>Pending charge<select name="charge" required>${options}</select></label>
            <label>Stripe Fees report ID<input name="report" required pattern="frr_[A-Za-z0-9]+" maxlength="104" placeholder="frr_…" autocomplete="off"></label>
            <p>Use a completed itemized report by incurred date. Stream reads the amount directly from Stripe.</p>
            <label><input type="checkbox" name="zero"> If the report has no matching row, I have checked this specific charge in Stripe and confirmed its Tax Basic fee was zero.</label>
            <button type="submit">Record verified fee</button></form>` : (overdue ? (cardFees.length ? '<p>Stream can reconcile the tax fee once Stripe confirms the card fee.</p>' : '<p>No overdue Stripe Tax fees in this list.</p>') : '<p>No fees are waiting for confirmation.</p>');
          return html(200,workspacePage('Stripe Tax fees',session.csrf,'<a href="/setup/admin">Platform analytics</a><h1>' +
            (overdue ? 'Overdue transfer fees' : 'Stripe Tax fees') + '</h1>' +
            (overdue && overdue[0]?.waiting > overdue.length ? '<p>Showing the oldest 100 transfers.</p>' : '') + form + cardReview,{admin:true}));
        }
        if (method !== 'POST') return reject(405,'Use the review form.');
        let form;
        try { form = await readForm(req); } catch { return reject(400,'Use the review form.'); }
        if (form.csrf !== session.csrf) return reject(403,'Reload before recording fee evidence.');
        try {
          await reviewTaxFee({store,key:env.STRIPE_CONNECT_SECRET_KEY,platform:await checkout.platformId(),
            chargeId:form.charge,reportId:form.report,confirmZero:form.zero === 'on',reviewer:session.owner});
        } catch (error) { return reject(422,error.message); }
        return redirect(basePath + '/tax-fees' + (searchParams.get('overdue') === '1' ? '?overdue=1' : ''));
      }
      if (method === 'POST' && path === basePath + '/sign-out') {
        let form;
        try { form = await readForm(req); } catch { return reject(400, 'Use the sign-out form.'); }
        if (form.csrf !== session.csrf) return reject(403, 'Reload before signing out.');
        store.signOut(sessionId);
        return redirect(signInPath, { 'Set-Cookie': cookie('', 0) });
      }
      return reject(404, 'Page unavailable.');
    }
    const preview = previewPattern.exec(path);
    if (!session) {
      if (get && path === '/setup') return redirect('/setup/home');
      if (get && (path === '/setup/dashboard' || path === '/setup/settings' || path === '/setup/dashboard/new')) return redirect(signInPath);
      if (get && path === reportingCallback) return redirect(signInPath, { 'Referrer-Policy': 'no-referrer' });
      if (get && callbackPattern.test(path)) return showAccess(401, 'Your Stream session has ended. Sign in again and continue from the Stripe card.', true);
      return reject(401, 'Sign in to your filmmaker workspace.');
    }
    if (get && path === '/setup') return redirect('/setup/settings');
    if (get && path === '/setup/settings') return display();
    const owner = session.owner;
    if (path==='/setup/vimeo' || path==='/setup/vimeo/callback') return vimeoWorkspace({store,owner,session,env,configured:vimeoAvailable,origin,req,params:searchParams,readForm,redirect,reject,
      json:value=>send(200,'application/json; charset=utf-8',JSON.stringify(value),{...commonHeaders,'Cache-Control':'private, no-store'}),
      page:inner=>html(200,workspacePage('Import from Vimeo',session.csrf,'<div class="import-workspace section-stack"><h1>Import from Vimeo</h1>'+inner+'</div>',{dashboard:true,vimeo:true}),{'Content-Security-Policy':csp + "; connect-src 'self'"}),fetchImpl:reportFetch,kick:kickImports});
    const audiencePath = /^\/setup\/audience\/([fp]-[a-f0-9-]{36})$/.exec(path);
    if (audiencePath && get) {
      if (audiencePath[1].startsWith('p-')) {
        const program=store.program(owner,audiencePath[1]);
        return program ? redirect(filmTabUrl(program.id, 'analytics', searchParams)) : reject(404,'Program unavailable.');
      }
      const film=store.film(owner,audiencePath[1]);
      if (film && searchParams.has('scene')) {
        if (searchParams.get('rev')!==film.revision) return reject(409,'This film revision changed.');
        const start=Number(searchParams.get('scene'));
        if (!Number.isSafeInteger(start)||start<0||start>=film.duration) return reject(400,'Invalid scene position.');
        const media=await openFilm(sourceFor({...store.credentials(owner,film.bucket),objectKey:film.objectKey}),{previewSeconds:0});
        try {
          if (media.revision!==film.revision) return reject(409,'The source changed.');
          return sendMp4(await media.scene(start),commonHeaders);
        } finally { media.close(); }
      }
      return film ? redirect(filmTabUrl(film.id, 'analytics', searchParams)) : reject(404,'Film unavailable.');
    }
    const screenPath = /^\/setup\/screeners\/([fp]-[a-f0-9-]{36})$/.exec(path);
    if (screenPath) {
      const film=isProgramId(screenPath[1]) ? store.program(owner,screenPath[1]) : store.film(owner,screenPath[1]);
      if (!film || film.programId) return reject(404,'Film unavailable.');
      if (get) return redirect(filmTabUrl(film.id, 'screeners'));
      if (method!=='POST') return reject(405,'Use the screening form.');
      const form = await readForm(req, 96 * 1024); // Up to 100 URL-encoded guest addresses.
      if (form.csrf!==session.csrf) return reject(403,'Reload the screening form.');
      if (form.action === 'reveal-password') {
        const password = store.screeningPassword(owner, film.id, form.link || '');
        if (!password) return reject(404, 'Screening password unavailable.');
        return send(200, 'application/json', JSON.stringify({password}),
          {...commonHeaders, 'Cache-Control':'private, no-store', 'Cross-Origin-Resource-Policy':'same-origin'});
      }
      if (form.action==='create') {
        if (film.archived) return reject(409,'Restore this title before creating a screening link.');
        if (isProgramId(film.id)) {
          if (Number(form.version) !== film.version) return reject(409,'The lineup changed. Reload the program before creating a link.');
          const issue = screeningIssue(store, owner, film);
          if (issue) return reject(422, issue);
        }
        try {
          await createScreeningLink(store, owner, film, form, {
            from, key: env.RESEND_API_KEY, viewer: viewerOrigin(env, origin), fetchImpl: mailFetch
          });
        } catch (error) {
          if (error instanceof InvitationError) return reject(503, 'We couldn’t send the invitations. No link was saved. Reload the form and try again.');
          return reject(422,'Check the screening settings and invited emails.');
        }
      } else if (!store.manageScreener(owner,film.id,form.link,form.action,form.email||'')) return reject(409,'Screening link unavailable.');
      return redirect(filmTabUrl(film.id, 'screeners'));
    }
    if (path === reportingPath || path === reportingCallback) {
      return reporting({ req, path, session, origin, params: searchParams, readForm, reject, redirect });
    }
    if (path === '/setup/coupons') {
      if (method !== 'POST') return reject(405,'Use the coupon form.');
      let data;
      try { data = await readForm(req); } catch { return reject(400,'Use the coupon form.'); }
      if (data.csrf !== session.csrf) return reject(403,'Reload before changing a coupon.');
      try { store.changeCoupon(owner,data); }
      catch (error) {
        if (error.code !== 'coupon_invalid') throw error;
        return display(422,{initialSection:'coupons',error:error.message});
      }
      return redirect('/setup/settings?section=coupons#coupons');
    }
    const step = (title, inner, options) => workspacePage(title, session.csrf, '<h1>' + escapeHtml(title) + '</h1>' + inner, options);
    const draftLocation = draft => draft.programTarget ? detailsUrl(draft.programTarget.id) : '/setup/dashboard#' + draft.id;
    const newFilm = (status = 200, feedback = {}) => {
      const { r2, draft } = store.maker(owner);
      if (store.film(owner, draft.id)) return feedback.error ? dashboard(status, feedback.error) : redirect(draftLocation(draft));
      const message = feedback.error ? `<p class="feedback error" role="alert">${escapeHtml(feedback.error)}</p>` :
        feedback.notice ? `<p class="feedback" role="status">${escapeHtml(feedback.notice)}</p>` : '';
      const target = draft.programTarget;
      const back = target ? '<a href="' + escapeHtml(detailsUrl(target.id)) + '">Back to program</a>' : '<a href="/setup/dashboard#films">Back to films</a>';
      return html(status, step(target ? 'Add ' + target.role + ' video' : 'Add a film', message + '<section id="film" class="film-card">' + filmSection({
        r2: r2 ? { ...r2, status: 'ready' } : {}, draft, csrf: session.csrf,
        rights: { accepted: Boolean(draft.rights), statement: rightsStatement }
      }) + '</section><p>' + back + '</p>', { dashboard: true, filmUpload: true }),
        { 'Content-Security-Policy': csp.replace("media-src 'self'", "media-src 'self' blob:") + "; connect-src 'self'; frame-src 'self'" });
    };
    const dashboard = (status = 200, error, selectionFilm, selectedTab) => {
      if (metricsOnly) return metrics(filmmakerDashboard({ store, session, searchParams, metricsOnly: true }));
      const viewer = viewerOrigin(env, origin);
      const port = localPreviewPort(env);
      const previewOrigin = port && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin) ? 'http://127.0.0.1:' + port : viewer;
      return html(status, filmmakerDashboard({ store, session, viewer, previewOrigin, searchParams, vimeoAvailable,
        error, selectionFilm, tab: selectedTab ?? (['/setup/dashboard/settings', '/setup/film/prices'].includes(path) ? 'price' : searchParams.get('tab')), listedFilmIds: publications.listedFilmIds(owner) }), { 'Content-Security-Policy': dashboardCsp(previewOrigin) });
    };
    const paymentIssue = id => dashboard(422, {
      message: 'Connect Stripe and complete your account setup before publishing.',
      href: '/setup/settings#payments', label: 'Review payments'
    }, id, 'details');
    const subtitlePath = /^\/setup\/subtitles\/(f-[a-f0-9-]{36})$/.exec(path);
    if (subtitlePath) {
      const film = store.film(owner,subtitlePath[1]);
      if (!film) return reject(404,'Film unavailable.');
      const subtitlesUrl = programId => {
        const itemId = programId || film.programId || film.id;
        return detailsUrl(itemId, {anchor: subtitleAnchor(film.id, programId || film.programId)});
      };
      if (get) return redirect(subtitlesUrl());
      if (method !== 'POST') return reject(405,'Use the subtitle form.');
      if (film.archived) return reject(409,'Restore this film before editing subtitles.');
      const type = req.headers['content-type'] ?? '';
      if (!type.startsWith('multipart/form-data;')) return reject(415,'Use the subtitle upload form.');
      let data;
      try { data = await new Response(await formBytes(req,16 * maxSrtBytes + 65536),{headers:{'Content-Type':type}}).formData(); }
      catch (e) { return reject(e.statusCode ?? 400, e.statusCode === 413 ? 'Save fewer SRT files at once (8 MiB per save).' : 'Choose an SRT file up to 512 KiB.'); }
      if (data.get('csrf') !== session.csrf) return reject(403,'Reload before editing subtitles.');
      const programId = data.get('program');
      if (programId) {
        const parent = isProgramId(programId) && store.program(owner, programId);
        if (!parent || parent.archived || !parent.members.some(member => member.filmId === film.id))
          return reject(409,'The program lineup changed. Reload it before editing subtitles.');
      }
      if (data.get('action') === 'save-list') {
        let edits;
        try { edits = await subtitleEdits(data, film.duration); }
        catch (error) { return reject(422, error.message); }
        const tracks = store.saveSubtitleList(owner, film.id, data.get('revision'), edits);
        if (!tracks) return reject(409, 'These subtitles changed. Reload before saving.');
        if (req.headers.accept === 'application/json') return send(200, 'application/json', JSON.stringify({tracks}), commonHeaders);
        return redirect(subtitlesUrl(programId));
      }
      const id = data.get('track'), action = data.get('action');
      if (typeof id !== 'string' || !['save','remove'].includes(action) || (action === 'remove' && !id)) return reject(400,'Use the subtitle form.');
      let track;
      if (action === 'save') {
        const file = data.get('file');
        if (!file?.name || !/\.srt$/i.test(file.name)) return reject(422,'Choose an SRT file.');
        try {
          track = subtitleInfo(data.get('language'),data.get('label'),data.get('kind'));
          track.vtt = readSrt(new Uint8Array(await file.arrayBuffer()),film.duration);
        } catch (e) { return reject(422,e.message); }
      }
      if (!store.saveSubtitle(owner,film.id,data.get('revision'),id,track)) return reject(409,'This film or subtitle changed. Reload before saving.');
      return redirect(subtitlesUrl(programId));
    }
    const programPath = /^\/setup\/program\/(p-[a-f0-9-]{36})$/.exec(path);
    const program = programPath ? store.program(owner, programPath[1]) : null;
    if (programPath && !program) return reject(404, 'Program unavailable.');
    const editProgram = (saved, status, message) => dashboard(status, message, saved.id, 'details');
    if (program && get) {
      const url = new URL(filmTabUrl(program.id, 'details'), origin);
      for (const name of ['saved', 'uploaded', 'removed']) {
        if (searchParams.has(name)) url.searchParams.set(name, searchParams.get(name));
      }
      const member = searchParams.get('subtitles');
      if (program.members.some(item => item.filmId === member)) url.hash = 'subtitles-' + program.id + '-' + member;
      return redirect(url.pathname + url.search + url.hash);
    }
    const ownedItem = id => isProgramId(id) ? store.program(owner, id) : store.film(owner, id);
    const thumb = /^\/setup\/thumbnail\/([fp]-[a-f0-9-]{36})(?:\/(?:(source|poster)\.jpg|(settings)))?$/.exec(path);
    if (thumb) {
      const film = ownedItem(thumb[1]);
      if (!film) return reject(404, 'Film unavailable.');
      try {
        if (get) {
          if (thumb[2]) {
            const image = thumb[2] === 'source' ? (await thumbnails.read(owner, film))?.data : await thumbnails.poster(owner, film);
            return image ? send(200, 'image/jpeg', image, commonHeaders) : reject(404, 'No thumbnail.');
          }
          if (!thumb[3]) return redirect(detailsUrl(film.id, {anchor: 'thumbnail-' + film.id}));
          const saved = film.thumbnail ? await thumbnails.read(owner, film, 'HEAD') : null;
          if (film.thumbnail === 'pending') store.reconcileThumbnail(owner, film.id, saved?.version || '');
          return send(200, 'application/json', JSON.stringify({ frame: saved?.frame || centerFrame, version: saved?.version || '' }), commonHeaders);
        }
        if (method !== 'POST' || thumb[2] || thumb[3]) return reject(405, 'Use the thumbnail editor.');
        if (film.archived) return reject(409, 'Restore this title before changing its thumbnail.');
        if (req.headers['x-stream-csrf'] !== session.csrf) return reject(403, 'Reload the editor before saving.');
        const intent = req.headers['x-thumbnail-action'];
        if (!['save', 'delete'].includes(intent) || req.headers['content-type'] !== 'application/octet-stream') return reject(400, 'Use the thumbnail editor.');
        const chunks = [];
        let length = 0;
        if (Number(req.headers['content-length']) > maxThumbnailBytes) return reject(413, 'Choose an image up to 8 MB.');
        for await (const chunk of req) {
          length += chunk.length;
          if (length > maxThumbnailBytes) return reject(413, 'Choose an image up to 8 MB.');
          chunks.push(chunk);
        }
        let frame;
        try { frame = JSON.parse(req.headers['x-thumbnail-frame'] || '{}'); } catch { return reject(422, 'Check the thumbnail framing.'); }
        const version = await thumbnails.change(owner, film, { version: req.headers['x-thumbnail-version'] || '',
          frame, input: Buffer.concat(chunks), remove: intent === 'delete' });
        return send(200, 'application/json', JSON.stringify({ version }), commonHeaders);
      } catch (e) {
        const message = e instanceof ThumbnailError ? e.message : 'The thumbnail is temporarily unavailable. Try again.';
        const status = e instanceof ThumbnailError ? e.status : 503;
        if (get && !thumb[2]) return html(status, step('Film thumbnail', '<p role="alert">' + escapeHtml(message) +
          '</p><p><a href="/setup/dashboard#' + film.id + '">Back to film</a></p>', { dashboard: true }));
        return reject(status, message);
      }
    }
    if (get && path === '/setup/dashboard') return dashboard();
    if (get && path === '/setup/dashboard/new') return newFilm();
    if (get && path === '/setup/stripe/reset') {
      const { state, confirmation } = store.stripeContext(owner, mode);
      if (!state.accountId && !state.flow && !state.createRequest) return redirect('/setup/settings#payments');
      return html(200, step('Reset Stripe connection', renderStripeReset(session.csrf, mode, state, confirmation)));
    }
    const upgradePath = /^\/setup\/r2\/uploads(?:\/([fp]-[a-f0-9-]{36}))?$/.exec(path);
    const upgradeFilm = upgradePath?.[1] || (upgradePath && searchParams.get('film'));
    const upgradeBucket = () => upgradeFilm ? ownedItem(upgradeFilm)?.bucket : store.maker(owner).r2;
    const bucketAction = upgradePath ? '/setup/r2/uploads' + (upgradeFilm ? '/' + encodeURIComponent(upgradeFilm) : '') : '/setup/r2/access';
    const bucketAccess = (status, location, error) => {
      const replacing = upgradePath && upgradeBucket()?.uploads;
      const title = replacing ? 'Replace R2 key' : upgradePath ? 'Enable bucket uploads' : 'Connect your private bucket';
      return html(status, step(title, renderBucketAccess(session.csrf, location, error, bucketAction, replacing)));
    };
    if (get && upgradePath) {
      const bucket = upgradeBucket();
      return bucket ? bucketAccess(200, bucket) : reject(404, 'Storage connection unavailable.');
    }
    if (get && path === '/setup/r2/access') {
      const location = store.storageDraft(owner);
      return location ? bucketAccess(200, location) : redirect('/setup/settings#storage');
    }
    function previewTracks(film) {
      return store.subtitleList(owner,film.id,film.revision).map(t =>
        `<track kind="${t.kind}" srclang="${escapeHtml(t.language)}" label="${escapeHtml(t.label)}" src="${path}/${t.id}.vtt">`).join('');
    }
    function sendPreviewTrack(film,seconds) {
      const text = store.subtitleFile(owner,film.id,film.revision,preview[3]);
      return text && seconds ? send(200,'text/vtt; charset=utf-8',safeVtt(text,seconds),commonHeaders) : reject(404,'Preview unavailable.');
    }
    if (get && preview && isProgramId(preview[1])) {
      const saved = store.program(owner, preview[1]);
      if (!saved) return reject(404, 'Program unavailable.');
      try {
        const offer = publications.programPreview(owner, saved.id);
        const source = offer.previewSeconds && (!preview[2] || preview[3]) ? store.film(owner,offer.previewId) : null;
        if (preview[3]) return source ? sendPreviewTrack(source,offer.previewSeconds) : reject(404,'Preview unavailable.');
        if (!preview[2]) {
          const films = store.programLibrary(owner,saved.id);
          const tracks = source ? previewTracks(source) : '';
          return html(200,step(saved.title, renderPrivateProgram(saved,films,path,tracks), {dashboard:true,programPreview:true}));
        }
        if (!offer.previewSeconds) return reject(404, 'This program opens directly at its offers.');
        const key = saved.id + '/' + saved.version;
        if (!activePreviews.has(key)) {
          const clip = async () => {
            const media = await publications.openProgramPreview(owner, saved.id);
            try { return await media.preview(offer.previewSeconds); } finally { media.close(); }
          };
          activePreviews.set(key, clip().finally(() => activePreviews.delete(key)));
        }
        return sendMp4(await activePreviews.get(key), commonHeaders);
      } catch (e) { return editProgram(saved, e.status || 422, e.status === 422 ? e.message : 'Check the lineup and its original videos before previewing.'); }
    }
    if (get && preview) {
      const film = store.film(owner, preview[1]);
      const seconds = film && savedPreviewSeconds(film.previewSeconds, film.duration);
      if (!film || !seconds) return reject(404, 'Preview unavailable.');
      if (preview[3]) return sendPreviewTrack(film,seconds);
      const poster = film.thumbnail ? ' poster="/setup/thumbnail/' + film.id + '/poster.jpg"' : '';
      if (!preview[2]) {
        const tracks = previewTracks(film);
        return html(200, step(film.title, '<p>Private ' + seconds + '-second preview</p><video controls playsinline preload="metadata"' + poster + ' src="' +
        path + '/clip.mp4">' + tracks + '</video><p><a href="/setup/dashboard#' + film.id + '">Back to film</a></p>', { dashboard: true }));
      }
      const key = film.id + '/' + seconds;
      if (!activePreviews.has(key)) {
        activePreviews.set(key, inspect(owner, film.bucket, film.objectKey, film.revision, seconds).finally(() => activePreviews.delete(key)));
      }
      try { return sendMp4((await activePreviews.get(key)).preview, commonHeaders); }
      catch { return reject(409, 'The film changed or storage is unavailable. Check the original in Cloudflare.'); }
    }
    if (path === '/setup/bucket/files' || path === '/setup/bucket/preview') {
      if (method !== 'POST') return reject(405, 'Use the film picker.');
      if (req.headers['x-stream-csrf'] !== session.csrf) return reject(403, 'Reload the film form.');
      const { r2, draft } = store.maker(owner);
      if (!r2 || req.headers['x-draft-id'] !== draft.id || store.film(owner, draft.id) ||
          req.headers['x-active-bucket'] !== bucketSelection(r2)) return reject(409, 'The film draft or bucket changed. Reload the form.');
      if (!validRights(draft.rights)) return reject(403, 'Confirm your distribution rights first.');
      const listing = path === '/setup/bucket/files';
      try {
        const data = await readForm(req);
        const credentials = store.credentials(owner, r2);
        if (listing) {
          if ((data.cursor || '').length > 4096) return reject(400, 'Reload the file list.');
          const { files, next } = await listBucketVideos(credentials, {cursor:data.cursor, allFiles:data.all === 'yes'}, uploadFetch);
          const titles = store.bucketFilmTitles(owner, r2, files.map(file => file.key));
          return send(200, 'application/json', JSON.stringify({files:files.map(file => ({...file, title:titles.get(file.key)})), next}), commonHeaders);
        }
        if (!isBucketFileKey(data.key)) return reject(400, 'Choose a file from your bucket.');
        const slot = 'bucket-picker/' + owner;
        if (activePreviews.has(slot)) return reject(409, 'A preview is being prepared. Try again in a moment.');
        const render = async () => {
          const media = await openFilm(sourceFor({...credentials, objectKey:data.key}), { previewSeconds:3 });
          try {
            const seconds = Math.min(3, maxPreviewSeconds(media.duration));
            if (!seconds) throw new SetupError('This video is too short for a preview. You can still select it.', 422);
            return await media.preview(seconds);
          } finally { media.close(); }
        };
        activePreviews.set(slot, render().finally(() => activePreviews.delete(slot)));
        return send(200, 'video/mp4', await activePreviews.get(slot), commonHeaders);
      } catch (e) {
        if (e instanceof SetupError) return reject(e.statusCode, e.message);
        return reject(503, listing ? 'Could not list the videos. Check bucket access in Storage or try again.' :
          'This preview could not be prepared. Try again or choose another video.');
      }
    }
    const upload = /^\/setup\/upload\/(status|start|part|complete|cancel)$/.exec(path);
    if (upload) {
      if (method !== 'POST') return reject(405, 'Use the video upload form.');
      if (req.headers['x-stream-csrf'] !== session.csrf) return reject(403, 'Reload the film form before uploading.');
      if (busy.has(owner)) return reject(409, 'Another change is in progress. Try again.');
      busy.add(owner);
      try {
        const action = upload[1], id = req.headers['x-draft-id'], uploadId = req.headers['x-upload-id'];
        let result;
        if (action === 'part') {
          const state = uploads.status(owner, id);
          if (!state || state.complete || state.uploadId !== uploadId) return reject(409, 'Reload the current film upload.');
          if (req.headers['content-type'] !== 'application/octet-stream') return reject(415, 'Choose a video file.');
          if (Number(req.headers['content-length']) > UPLOAD_PART_BYTES) return reject(413, 'The video part is too large.');
          const chunks = [];
          let length = 0;
          for await (const chunk of req) {
            length += chunk.length;
            if (length > UPLOAD_PART_BYTES) return reject(413, 'The video part is too large.');
            chunks.push(chunk);
          }
          result = await uploads.part(owner, id, uploadId, Number(req.headers['x-part-number']), Buffer.concat(chunks));
        } else if (action === 'start') {
          const data = await readForm(req);
          result = await uploads.start(owner, id, { fileId: data.fileId, size: Number(data.size), extension: data.extension });
        } else if (action === 'status') result = uploads.status(owner, id);
        else result = await uploads[action](owner, id, uploadId);
        return send(200, 'application/json', JSON.stringify(result ?? null), commonHeaders);
      } catch (e) {
        return reject(e instanceof FilmUploadError ? e.statusCode : 503,
          e instanceof FilmUploadError ? e.message : 'The upload could not finish. Try again.');
      } finally { busy.delete(owner); }
    }
    const callback = callbackPattern.exec(path);
    if (!callback && method !== 'POST') return reject(404, 'Page unavailable.');
    if (callback && method !== 'GET') return reject(405, 'Return from Stripe using the original link.');
    const filmAction = ['/setup/rights', '/setup/film', '/setup/next'].includes(path);
    if (busy.has(owner)) return (filmAction ? newFilm : display)(409, { error: 'A setup step is still running. Wait a moment and reload.' });
    busy.add(owner);
    let editedFilm, savingProgramPrices = false;
    try {
      const data = callback ? {} : path === '/setup/dashboard/info'
        ? await readForm(req, 32768, ['creditRole', 'creditName']) : await readForm(req);
      if (!callback && data.csrf !== session.csrf) return reject(403, 'Reload the page before submitting this form.');
      if (path === '/setup/program/create') {
        if (store.programLibrary(owner, null).length < 2) return dashboard(422, 'Save at least two films to create a program.');
        const created = store.createProgram(owner);
        return redirect(filmTabUrl(created.id, 'details'));
      }
      if (program || path === '/setup/dashboard/publication') {
        const item = program || store.film(owner, data.filmId || '');
        if (!item || item.programId) return reject(404, 'Title unavailable.');
        editedFilm = item.id;
        const action = program ? data.action : data.visibility;
        if (program && Number(data.version) !== program.version)
          throw new SetupError('This program changed. Review the current draft before saving.', 409);
        if (action === 'restore') {
          if (!store.restoreTitle(owner, item.id)) throw new SetupError('This title is no longer archived.', 409);
          return redirect(detailsUrl(item.id));
        }
        if (item.archived) throw new SetupError('Restore this title first.', 409);
        const archive = action === 'archive';
        if (archive || action === (program ? 'unpublish' : 'private')) {
          const changed = program ? store.unpublishProgram(owner, item.id, { archive, version: program.version })
            : store.setFilmPublication(owner, item.id, false, { archive });
          if (!changed) throw new SetupError('This title changed. Reload the dashboard.', 409);
          if (await checkout.closeWithdrawnSessions(owner, item.id))
            throw new SetupError('This title is offline. Stream will retry closing unfinished checkouts with Stripe.', 503);
          return redirect(detailsUrl(item.id));
        }
        if (!program) {
          if (action !== 'public') throw new SetupError('Choose whether to publish this film.');
          if (!item.title?.trim()) throw new SetupError('Enter a film title and save the film details before publishing.', 422);
          if (!validRights(item.rights)) throw new SetupError('This film is missing distribution rights. Confirm your rights when adding the film.', 422);
          const result = await provider.refresh(store.stripeContext(owner, mode));
          if (result.status !== 'ready') return paymentIssue(item.id);
          try {
            await publications.publish(owner, item.id);
          } catch {
            return dashboard(422, {message:'Stream could not verify this film for publishing. Check access to the original file in R2.',
              href:'/setup/settings#storage', label:'Review storage'}, item.id, 'details');
          }
          return redirect('/setup/dashboard#' + item.id);
        }
      }
      if (program) {
        const version = Number(data.version);
        savingProgramPrices = data.action === 'save-prices';
        if (savingProgramPrices) {
          const previewId = program.previewFilmId || program.members.find(m => m.role === 'film')?.filmId;
          const duration = previewId ? store.film(owner, previewId)?.duration : undefined;
          const settings = settingsForm(data, {...program, duration});
          store.saveProgram(owner, program.id, {...program, ...settings}, version);
          return redirect(filmTabUrl(program.id, 'price'));
        }
        if (!['save','publish','preview','upload-opening','upload-closing','remove-opening','remove-closing'].includes(data.action)) throw new SetupError('Choose a program action.');
        const rights = data.rightsAccepted === 'yes' ? { version:'program-distribution-v1', statement: programRights, acceptedAt: new Date().toISOString() } : null;
        const removing = data.action.startsWith('remove-');
        const removedId = removing ? data[data.action.slice(7)] : undefined;
        const members = submittedLineup(data);
        const settings = settingsForm(data, program);
        const removedPreview = removing && removedId && data.previewFilmId === removedId;
        if (removedPreview) {
          const first = members.find(member => member.role === 'film');
          settings.previewSeconds = savedPreviewSeconds(settings.previewSeconds, first && store.film(owner, first.filmId)?.duration);
        }
        const saved = store.saveProgram(owner, program.id, { title:data.title || '', curator:data.curator, posterTemplate:data.posterTemplate, members,
          ...settings, previewFilmId: removedPreview ? null : data.previewFilmId || null,
          rights:removing ? null : rights }, version);
        if (data.action === 'publish') {
          if (!saved.title || saved.members.filter(member => member.role === 'film').length < 2 || !saved.rights)
            throw new SetupError('Enter a program title, select at least two films and confirm your distribution rights before publishing.', 422);
          if (!saved.prices.rent && !saved.prices.buy) return dashboard(422, {
            message: 'Draft saved. Set a rental or purchase price before publishing this program.',
            href: filmTabUrl(saved.id, 'price'), label: 'Set a price'
          }, saved.id, 'details');
          const result = await provider.refresh(store.stripeContext(owner, mode));
          if (result.status !== 'ready') return paymentIssue(saved.id);
          await publications.publish(owner, saved.id);
          return redirect('/setup/dashboard#' + saved.id);
        }
        if (data.action === 'preview') return redirect('/setup/preview/' + saved.id);
        if (data.action.startsWith('upload-')) {
          let draft = store.maker(owner).draft;
          if (store.film(owner, draft.id)) {
            store.nextDraft(owner);
            draft = store.maker(owner).draft;
          }
          const role = data.action.slice(7);
          const resuming = draft.programTarget?.id === saved.id && draft.programTarget.role === role;
          if (!resuming && (draft.title || draft.rights || draft.objectKey || store.upload(owner, draft.id))) {
            throw new SetupError('Your program draft is saved. Finish the current upload from the Dashboard before starting another upload.', 409);
          }
          store.saveDraft(owner, { ...draft, previewSeconds:0, prices:{ rent:null, buy:null }, programTarget:{ id:saved.id, role, version:saved.version } });
          return redirect('/setup/dashboard/new');
        }
        return redirect(detailsUrl(saved.id, removing ? {removed: data.action.slice(7)} : {saved: '1'}));
      }
      if (path === '/setup/sign-out') { store.signOut(sessionId); return redirect(signInPath, { 'Set-Cookie': cookie('', 0) }); }
      const { r2, draft } = store.maker(owner);
      if (callback || path === '/setup/stripe/start' || path === '/setup/stripe/check') {
        const ctx = store.stripeContext(owner, mode);
        const result = callback ? await provider.callback(ctx, callback[1], searchParams) :
          path === '/setup/stripe/start' ? await provider.start(ctx, data.mode, data.country) : await provider.refresh(ctx);
        if (result?.countryRequired) return html(200, step('Choose your business country', renderStripeCountryForm(session.csrf, data.mode)));
        return redirect(result?.redirect || '/setup/settings#payments');
      }
      if (path === '/setup/stripe/reset') {
        if (!store.resetStripe(owner, mode, data.confirmation)) {
          throw new SetupError('The Stripe connection changed. Review the current connection before resetting it.', 409);
        }
        if (await checkout.closeWithdrawnSessions(owner)) {
          return display(200, { notice: 'Stripe was reset. Stream is closing unfinished checkouts and will retry automatically.' });
        }
        return redirect('/setup/settings#payments');
      }
      if (upgradePath || ['/setup/r2', '/setup/r2/location', '/setup/r2/access'].includes(path)) {
        const guided = path !== '/setup/r2';
        const location = guided ? parseR2BucketUrl(data.bucketUrl) : bucketForm(data);
        const { accountId, bucket, jurisdiction } = location;
        const upgrade = Boolean(upgradePath);
        if (upgrade) {
          const current = upgradeBucket();
          if (!current || current.accountId !== accountId || current.bucket !== bucket || current.jurisdiction !== jurisdiction) return reject(409, 'The bucket changed. Reopen Storage settings.');
        } else store.saveStorageDraft(owner, { accountId, bucket, jurisdiction });
        if (path === '/setup/r2/location') return redirect('/setup/r2/access');
        let config;
        try {
          config = guided ? await resolveBucket(data) : location;
          const wantsUploads = upgrade || data.storageAccess === 'uploads';
          if (wantsUploads && data.uploadConsent !== 'yes') throw new R2SetupError('Confirm permission to store this bucket key for uploads.');
          await checkBucket(config);
          if (wantsUploads) {
            await verifyUploadAccess(config, thumbnailFetch);
            config = { ...config, uploads: true };
          }
        } catch (error) {
          const message = error instanceof R2SetupError ? error.message :
            'Cloudflare could not verify access. Check the selected bucket, jurisdiction and token, then try again.';
          const code = error instanceof R2SetupError ? error.statusCode : 422;
          if (guided) return bucketAccess(code, location, message);
          throw new SetupError(message, code);
        }
        store.saveBucket(owner, config, { select: !upgrade });
        if (!upgrade && !store.providerData(owner, 'cf-report', accountId))
          return redirect('/setup/settings?reporting=setup#reporting');
        return redirect(upgrade && upgradeFilm ? detailsUrl(upgradeFilm, {anchor: 'thumbnail-' + upgradeFilm}) : '/setup/settings#storage');
      }
      if (['/setup/film/prices', '/setup/dashboard/settings', '/setup/dashboard/info'].includes(path)) {
        const saved = store.film(owner, data.filmId || '');
        if (!saved || saved.programId) throw new SetupError('Saved film unavailable.', 404);
        editedFilm = saved.id;
        if (saved.archived) throw new SetupError('Restore this film before editing it.', 409);
        if (path === '/setup/dashboard/info') {
          const title = data.title?.trim();
          if (title !== undefined && (!title || title.length > 160 || /[\u0000-\u001f\u007f]/u.test(data.title))) {
            throw new SetupError('Enter a film title of up to 160 characters on one line.', 422);
          }
          const info = {};
          for (const { name, label, limit } of infoFields) {
            if (name === 'credits' && (data.creditRole || data.creditName)) {
              if (data.credits !== undefined || data.creditRole?.length !== data.creditName?.length)
                throw new SetupError('Submit one role and name field for each credit.', 422);
              const entries = data.creditName.map((name, i) => ({role:data.creditRole[i].trim(), name:name.trim()}))
                .filter(entry => entry.name || entry.role);
              const problem = creditProblem(entries, limit);
              if (problem) throw new SetupError(problem, 422);
              info.credits = entries.length ? entries : '';
              continue;
            }
            if (data[name] === undefined) {
              info[name] = saved.info?.[name] ?? '';
              continue;
            }
            const value = data[name].replace(/\r\n?/g, '\n').trim();
            if (value.length > limit || (name === 'byline' && /[\n\t]/u.test(value)) || /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value)) {
              throw new SetupError(`Enter up to ${limit} characters of plain text for ${label.toLowerCase()}.`, 422);
            }
            info[name] = value;
          }
          info.posterTemplate = posterChoice(data.posterTemplate ?? saved.info?.posterTemplate);
          store.setFilmInfo(owner, saved.id, info, title);
          const query = new URLSearchParams({ film: saved.id, saved: 'details' });
          if (data.poster) query.set('poster', posterChoice(data.poster));
          if (data.show !== undefined) {
            const fields = selectedFields(data.show);
            if (!fields.length) query.set('include', '');
            for (const field of fields) query.append('include', field.name);
          }
          return redirect('/setup/dashboard?' + query + '#info-' + saved.id);
        }
        const settings=settingsForm(data,saved);
        if (saved.vimeo?.original===false && settings.prices.buy) throw new SetupError('This Vimeo viewing copy can stream only. Upload an original to offer downloads.',422);
        store.setFilmSettings(owner,saved.id,settings);
        return redirect(filmTabUrl(saved.id, 'price'));
      }
      if (!filmAction) return reject(404, 'Page unavailable.');
      if (data.draftId !== draft.id) throw new SetupError('This tab has an older draft. Reload the page to continue.', 409);
      if (!r2) throw new SetupError('Connect your R2 bucket first.');
      const completed = store.film(owner, draft.id);
      if (path === '/setup/next') {
        if (!completed) throw new SetupError('Finish the current film before starting another.');
        store.nextDraft(owner);
      } else if (completed) {
        return redirect(draftLocation(draft));
      } else if (path === '/setup/rights') {
        if (data.rightsAccepted !== 'yes') throw new SetupError('Confirm your distribution rights before adding this film.');
        if (!draft.programTarget) {
          const title = (data.title ?? draft.title ?? '').trim();
          if (title.length > 160 || /[\u0000-\u001f\u007f]/u.test(title)) throw new SetupError('Enter a film title of up to 160 characters.');
          draft.title = title;
          draft.info = { ...draft.info, posterTemplate: posterChoice(data.posterTemplate ?? draft.info?.posterTemplate) };
        }
        draft.rights ??= { version: rightsVersion, statement: rightsStatement, acceptedAt: new Date().toISOString() };
        store.saveDraft(owner, draft);
      } else {
        if (!draft.rights) throw new SetupError('Confirm your distribution rights before adding this film.', 403);
        if (data.activeBucket && data.activeBucket !== bucketSelection(r2)) throw new SetupError('Your connected bucket changed. Reload and choose the video again.', 409);
        const title = (data.title || '').trim();
        const objectKey = data.objectKey || '';
        const saving = data.intent === 'save';
        const transfer = store.upload(owner, draft.id);
        if (!saving && transfer && !transfer.complete) throw new SetupError('Finish or discard the current upload before saving this film.', 409);
        if (title.length > 160 || Buffer.byteLength(objectKey) > 1024 || (!saving && (!title || !objectKey)) ||
            /[\u0000-\u001f\u007f]/u.test(title + objectKey) || (objectKey && !saving && objectKey.split('/').some(part => !part || part === '.' || part === '..'))) {
          throw new SetupError('Enter a film title and choose a video from your device or bucket.');
        }
        // Previously saved drafts and older forms retain their rental default.
        const settings = settingsForm(data, draft);
        const info = draft.programTarget ? undefined : { ...draft.info, posterTemplate: posterChoice(data.posterTemplate ?? draft.info?.posterTemplate) };
        store.saveDraft(owner, { ...draft, title, objectKey, ...settings, ...(info && {info}) });
        if (saving) return newFilm(200, { notice: 'Draft saved. You can return to this film any time.' });
        let film;
        try { film = await inspect(owner, r2, objectKey, undefined, settings.previewSeconds); }
        catch (error) {
          if (error instanceof SetupError) throw error;
          throw new SetupError('Stream could not read this film. Check bucket access and the supported video settings, or choose another video.', 422);
        }
        store.saveFilm(owner, r2, { id: draft.id, title, objectKey, ...settings, ...(info && {info}), rights: draft.rights, duration: film.duration, revision: film.revision, extension: film.extension, unsupportedSubtitles: film.unsupportedSubtitles }, draft.programTarget?.id, film.probe);
      }
      if (path === '/setup/film' && draft.programTarget) {
        const { id, role, version } = draft.programTarget;
        const target = store.program(owner, id);
        if (target && target.version === version) {
          const previous = target.members.find(member => member.role === role);
          const members = target.members.filter(member => member.role !== role);
          const extra = {filmId:draft.id, role};
          if (role === 'opening') members.unshift(extra);
          else members.push(extra);
          const replacesPreview = previous && previous.filmId === target.previewFilmId;
          store.saveProgram(owner, id, { ...target, members, rights:null,
            ...(replacesPreview && {previewFilmId:draft.id, previewSeconds:savedPreviewSeconds(target.previewSeconds, store.film(owner, draft.id).duration)}) }, version);
        }
        if (target) return redirect(detailsUrl(id, target.version === version ? {saved: '1'} : {uploaded: '1'}));
      }
      return redirect(path === '/setup/film' ? '/setup/dashboard#' + draft.id : '/setup/dashboard/new');
    } catch (e) {
      if (program) {
        const expected = e instanceof SetupError || e.status === 422 || e.status === 409;
        if (savingProgramPrices) return dashboard(expected ? (e.statusCode || e.status) : 503,
          expected ? e.message : 'The program prices could not be saved. Try again.', program.id, 'price');
        return editProgram(store.program(owner, program.id), expected ? (e.statusCode || e.status) : 503,
          expected ? e.message : 'Stream could not verify this program. Check the original files and payment connection, then try again.');
      }
      if (path.startsWith('/setup/dashboard/') || path === '/setup/film/prices') return dashboard(e instanceof SetupError ? e.statusCode : 503,
        e instanceof SetupError ? e.message : 'This change could not finish. Try again.', editedFilm);
      const show = filmAction ? newFilm : display;
      if (e instanceof SetupError || e instanceof StripeSetupError || e instanceof R2SetupError) return show(e.statusCode || 400, { error: e.message });
      return show(503, { error: 'This step could not finish. Your completed steps are saved. Try again.' });
    } finally { busy.delete(owner); }
  }
  return { handle, store, posterPlayback: {mode, payable: Boolean(checkout.configured || mode === 'live'),
    checkout: {salesTerritory: checkout.salesTerritory}, recovery: Boolean(from)}, close() {
      clearInterval(reportTimer);
      if (checking) checking.finally(() => store.close());
      else store.close();
    } };
}
