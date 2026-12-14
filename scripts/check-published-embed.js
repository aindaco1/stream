// Signed-out layout check only. Never click a payment control or log page URLs.
import { chromium, firefox, webkit } from 'playwright';
import { playerId } from '../src/oembed.js';

const [site, player] = process.argv.slice(2).map(value => URL.parse(value));
function publicPage(url) {
  return url && !url.username && !url.password && !url.hash &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
}
if (!publicPage(site) || site.search || !publicPage(player) || !playerId(player, player.origin)) {
  console.error('Usage: npm run check:embed -- <published page without query> <public player link>. Use HTTPS or local development URLs.');
  process.exit(2);
}

async function inspect(page) {
  const response = await page.goto(site.href, { waitUntil: 'domcontentloaded' });
  if (!response?.ok()) return 'Publisher page unavailable';
  // A builder can wrap the player in its own document. Bring lazy frames into view.
  for (const host of page.frames()) {
    for (const element of await host.locator('iframe[loading="lazy"]').all()) {
      if (await element.isVisible()) await element.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
    }
  }
  const matches = frame => {
    const url = URL.parse(frame.url());
    return frame.parentFrame() && url?.origin === player.origin && url.pathname === player.pathname;
  };
  const frame = page.frames().find(matches) ??
    await page.waitForEvent('framenavigated', { predicate: matches, timeout: 8000 }).catch(() => null);
  if (!frame) return 'Player missing. Check the block, lazy loading and frame policy';

  const issues = new Set();
  for (let child = frame; child.parentFrame(); child = child.parentFrame()) {
    const element = await child.frameElement();
    const sandbox = await element.getAttribute('sandbox');
    if (sandbox !== null) {
      const allowed = sandbox.split(/\s+/);
      for (const capability of ['scripts', 'same-origin', 'forms', 'popups', 'popups-to-escape-sandbox', 'downloads']) {
        if (!allowed.includes('allow-' + capability)) issues.add('no ' + capability);
      }
    }
    if (!await element.isVisible()) issues.add('hidden frame');
  }
  if (!issues.has('no scripts') && !issues.has('no same-origin')) {
    await frame.locator('body[data-published="true"] #download[target]').waitFor({ state: 'attached', timeout: 8000 })
      .catch(() => issues.add('sales player did not initialize'));
  }
  const size = await frame.evaluate(() => [innerWidth, innerHeight, document.documentElement.scrollWidth]);
  if (size[0] < size[2]) issues.add('player overflows');
  if (size[1] < 500) issues.add('limited room for bank verification');
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) issues.add('page overflows');
  return size[0] + '×' + size[1] + ' — ' + (issues.size ? [...issues].join(', ') : 'layout OK');
}

for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch();
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 820 }, acceptDownloads: false });
      try {
        const result = await inspect(page).catch(() => 'Page or frame unavailable');
        console.log(engine.name(), width, result);
        if (!result.endsWith('layout OK')) process.exitCode = 1;
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
}
