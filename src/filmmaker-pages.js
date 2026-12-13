import { groupProgress, screeningManager, screeningProgress } from './film-workspace.js';
import { audiencePage, programAudiencePage } from './audience.js';
import { billingForBucket } from './storage-billing.js';
import { checkoutAvailability } from './filmmaker-help.js';
import { stripeSetupStateForMode } from './setup-stripe.js';
import { renderDashboard, renderSettingsPage } from './setup-view.js';

export const workspaceCsp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; form-action 'self' https://*.stripe.com; frame-ancestors 'none'; base-uri 'none'";
export const settingsCsp = workspaceCsp.replace('https://*.stripe.com', 'https://*.stripe.com https://dash.cloudflare.com');
export const dashboardCsp = previewOrigin =>
  workspaceCsp.replace("img-src 'self'", "img-src 'self' blob:") + "; connect-src 'self'; frame-src " + previewOrigin + " 'self'";

export function filmmakerSettings({ store, session, env = {}, provider, salesTerritory, path, searchParams, feedback }) {
  const coupons = searchParams.get('section') === 'coupons' || feedback?.initialSection === 'coupons';
  const { r2, stripe, draft, couponSettings } = store.filmmakerSettings(session.owner,coupons);
  const mode = store.paymentMode;
  const state = stripeSetupStateForMode(stripe, mode);
  return renderSettingsPage({
    couponSettings, filmmaker: { name: session.email || session.owner }, csrf: session.csrf,
    initialSection: coupons ? 'coupons' : path.startsWith('/setup/stripe/') ? 'payments' : 'storage',
    stripe: {
      configured: provider.configured, mode, existingAvailable: provider.existingOAuth,
      availability: mode === 'live' ? checkoutAvailability(salesTerritory) : '',
      hasAccount: Boolean(state.accountId), creating: Boolean(state.createRequest),
      canReset: Boolean(state.accountId || state.flow || state.createRequest),
      unsupportedCountry: state.unsupportedCountry, status: state.status || 'unconnected',
      reason: state.reason, businessName: state.businessName, accountId: state.accountId
    },
    r2: {
      ...r2, status: r2 ? 'ready' : 'unconnected',
      reportingAvailable: Boolean(env.CLOUDFLARE_OAUTH_CLIENT_ID && env.CLOUDFLARE_OAUTH_CLIENT_SECRET),
      reportingStep: searchParams.get('reporting'),
      reportingFailed: r2 && store.reportFailed?.(session.owner, r2.accountId),
      billing: r2 && store.providerData && billingForBucket(store, session.owner, r2)
    }, draft,
    chooseBucket: (path === '/setup/settings' && searchParams.get('bucket') === 'change') || ['/setup/r2', '/setup/r2/location'].includes(path),
    ...feedback
  });
}

export function filmmakerDashboard({ store, session, vimeoAvailable, viewer, previewOrigin = viewer, searchParams, error,
  selectionFilm = searchParams?.get('film'), listedFilmIds, tab = searchParams?.get('tab'), metricsOnly = false }) {
  const owner = session.owner;
  if (metricsOnly && tab === 'screeners' && selectionFilm) {
    return store.screeningLinks(owner, selectionFilm)
      .flatMap(link => {
        if (!link.restricted) return link.aggregate ? groupProgress(link) : '';
        if (link.state === 'revoked' || link.deadline <= Date.now()) return '';
        return link.guests.map(screeningProgress);
      }).join('');
  }
  const films = store.dashboardFilms(owner, listedFilmIds, { includeSubtitles: !metricsOnly });
  const programs = metricsOnly ? store.programStats(owner) : store.programs(owner);
  const recentRevenue = films.some(f => f.stats.revenue) || programs.some(p => p.stats.revenue)
    ? store.recentRevenue(owner) : null;
  if (metricsOnly) return renderDashboard({ films, programs, recentRevenue, metricsOnly, completedDraft: false });
  const film = films.find(item => item.id === selectionFilm);
  const program = programs.find(item => item.id === selectionFilm);
  let panel;
  if ((film || program) && tab === 'screeners') panel = screeningManager(store, owner, film || program, session.csrf, viewer);
  if (film && tab === 'analytics') panel = audiencePage(store, owner, film, searchParams);
  if (program && tab === 'analytics') panel = programAudiencePage(store, owner, program, searchParams);
  const previewId = program?.previewFilmId || program?.members.find(member => member.role === 'film')?.filmId;
  const programPreviewDuration = tab === 'price' && previewId ? store.film(owner, previewId)?.duration : undefined;
  const programExtras = programs.length ? store.programExtras(owner) : [];
  const extraTracks = programExtras.length ? store.programSubtitleTracks(owner, programExtras.map(film => ({ filmId: film.id }))) : undefined;
  const removedRole = searchParams.get('removed');
  const programNotice = ['opening','closing'].includes(removedRole) ? 'Video removed from the draft. The original stays in your bucket.' :
    searchParams.has('uploaded') ? 'Your video is ready. The program changed during upload. Choose the video under Opening or Closing.' :
    searchParams.get('saved') === '1' ? 'Program draft saved.' : '';
  return renderDashboard({
    ...store.dashboardDraft(owner), vimeoAvailable, films, programs, recentRevenue, programPreviewDuration, programExtras, extraTracks, programNotice,
    csrf: session.csrf, owner: session.email || owner, error, origin: viewer, previewOrigin,
    selectionFilm, tab, panel, infoSaved: searchParams.get('saved') === 'details',
    selection: searchParams.has('include') || searchParams.has('poster') ? searchParams.getAll('include').join(',') : undefined,
    poster: searchParams.get('poster')
  });
}
