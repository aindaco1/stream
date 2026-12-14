// Run in a disposable workspace. No network access or live provider credentials.
import { DatabaseSync } from 'node:sqlite';
import { platformSample } from '../test/fixtures/platform-sample.js';
import { agreementPath } from '../src/filmmaker-agreement.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import axe from 'axe-core';
import { auditPageMetadata } from '@dustwave/test-core/page-metadata';
import { canonical } from '../src/public-discovery.js';
import { chromium, firefox, webkit } from 'playwright';
import { makeServer } from '../src/server.js';
import { sampleGroupScreenings, sampleScreening } from '../test/fixtures/screening-progress.js';
import { createSetup } from '../src/setup.js';

const directory = await mkdtemp(join(tmpdir(), 'stream-quality-'));
const env = {STREAM_TURNSTILE_SITE_KEY:'test', STREAM_TURNSTILE_SECRET_KEY:'test',
  RESEND_API_KEY:'test', STREAM_RECOVERY_FROM:'sender@example.test'};
let screeningEmail, invitations;
async function mailFetch(_, options) {
  const message = JSON.parse(options.body);
  if (Array.isArray(message)) invitations = message;
  else screeningEmail = message;
  return Response.json({id:randomUUID()});
}
const setup = await createSetup({ directory, env, stripe:{configured:false}, mailFetch });
const app = await makeServer(null, {setup, screenerStore:setup.store, demoEnv:env, mode:'test', mailFetch});
let browser;
try {
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + app.address().port;
  env.STREAM_VIEWER_ORIGIN = origin;
  const {store} = setup;
  const owner = 'Local filmmaker';
  const token = store.signIn(store.invite(owner));
  const bucket = { accountId:'a'.repeat(32), bucket:'sample-library', jurisdiction:'default' };
  store.saveBucket(owner, {...bucket,accessKeyId:'test',secretAccessKey:'test',uploads:true});
  const rights = {statement:'Test fixture', version:'v1', acceptedAt:new Date().toISOString()};
  const films = ['A long title ' + 'x'.repeat(80), 'Second film'].map(title => {
    const id = 'f-' + randomUUID();
    store.saveFilm(owner,bucket,{id,title,revision:'1',objectKey:id+'.mp4',duration:240,
      rights,previewSeconds:10,prices:{rent:299,buy:799},rentalHours:48});
    return id;
  });
  const program = store.createProgram(owner);
  const saved = store.saveProgram(owner,program.id,{...program,title:'Double feature',rights,
    members:films.map(filmId=>({filmId,role:'film'}))},program.version);
  const link = await sampleScreening(store, owner, store.film(owner, films[0]), {label:'Festival'});
  const programLink = await sampleScreening(store, owner, saved);
  await sampleGroupScreenings(store, owner, [store.film(owner, films[0]), saved]);
  const admin = store.signIn(store.invite('Local operator', 'admin'), 'admin');
  const ledger = new DatabaseSync(join(directory, 'setup.sqlite'));
  try { platformSample(ledger, store); } finally { ledger.close(); }
  const screening = '/s/' + link.token + '/';
  const dashboard = '/setup/dashboard';
  const routes = ['/', '/faq', '/coming-soon', '/terms', '/privacy', '/subprocessors', '/admin/sign-up', '/admin/sign-in', agreementPath, '/example/market-street', screening];
  const privateRoutes = [dashboard, '/setup/dashboard/new', '/setup/settings', '/setup/settings#payments',
    '/setup/settings?section=coupons#coupons', '/setup/vimeo', '/setup/admin', '/setup/admin?maker=mesa&sort=netRevenue'];
  for (const id of [films[0],program.id]) {
    for (const tab of ['details','price','screeners','analytics'])
      privateRoutes.push(dashboard+'?film='+id+'&tab='+tab+'#'+id);
  }
  const engine = {chromium, firefox, webkit}[process.env.STREAM_BROWSER_ENGINE || 'chromium'];
  const next = engine === webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  browser = await engine.launch(engine === chromium ? {channel:process.env.STREAM_BROWSER_CHANNEL || 'chromium'} : {});
  const issues = new Set();
  const layouts = [[320,740,'light'],[768,700,'dark'],[1280,800,'dark']];
  for(const [width,height,colorScheme] of layouts) {
    const context = await browser.newContext({viewport:{width,height},hasTouch:width < 900,colorScheme,reducedMotion:'reduce'});
    await context.route('**/*',route=>new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    const inbox = 'https://mail.example.test/';
    await page.route(inbox, route => route.fulfill({contentType:'text/html',body:screeningEmail.html}));
    let settingsHover;
    let homeHeaderHeight;
    let homeGap;
    const anchors = new Map();
    const links = new Set();
    const headerHeight = () => page.evaluate(() => document.querySelector('.masthead')?.offsetHeight);
    page.on('pageerror',error=>issues.add('Browser error '+error.message));
    for (const path of [...routes,...privateRoutes]) {
      if (path===dashboard) await context.addCookies([{name:'stream_setup',url:origin,value:token}]);
      if (path==='/setup/admin') await context.addCookies([{name:'stream_admin',url:origin,value:admin}]);
      const res=await page.goto(origin+path);
      if (res) assert.equal(res.status(),200,path);
      assert.equal(await page.getByRole('heading', {level:1}).count(), 1, 'One accessible page heading');
      if (canonical(path)) {
        const errors = await page.evaluate('(' + auditPageMetadata + ')(document, location.pathname)');
        assert.deepEqual(errors, []);
        const metadata = await page.evaluate(() => {
          const tag = key => document.querySelector('meta[property="' + key + '"], meta[name="' + key + '"]')?.content;
          return {
            ids: [...document.querySelectorAll('[id]')].map(el => el.id),
            links: [...document.links].filter(a => a.origin === location.origin && a.hash).map(a => a.pathname + a.hash),
            url: document.querySelector('link[rel=canonical]').href,
            matches: ['title','description','image','image:alt'].every(key =>
              tag('og:' + key) && tag('og:' + key) === tag('twitter:' + key)),
            valid: tag('og:title') === document.title && tag('og:description') === tag('description')
          };
        });
        const {ids, links:local, ...tags} = metadata;
        assert.deepEqual(tags, {url:canonical(path), matches:true, valid:true});
        assert.equal(new Set(ids).size, ids.length, path + ' duplicate IDs');
        anchors.set(path, new Set(ids));
        for (const link of local) links.add(link);
      } else {
        assert.equal(await page.locator('link[rel=canonical], meta[property^="og:"], meta[name^="twitter:"]').count(), 0);
        if (res) assert.match(res.headers()['x-robots-tag'], /noindex/);
      }
      const masthead = await headerHeight();
      if (path === '/') homeHeaderHeight = masthead;
      if (masthead) {
        assert.equal(masthead, homeHeaderHeight, path + ' matches the homepage header');
        const gaps = await page.evaluate(() => {
          const first = parent => [...parent.children].find(item => item.offsetHeight).getBoundingClientRect().top;
          const bottom = document.querySelector('.masthead').getBoundingClientRect().bottom;
          const nav = document.querySelector('.workspace-nav');
          const content = first(document.querySelector('main'));
          return nav ? [first(nav) - bottom, content - nav.getBoundingClientRect().bottom] : [content - bottom];
        });
        if (path === '/') homeGap = gaps[0];
        for (const gap of gaps) assert.ok(Math.abs(gap - homeGap) < 1, path + ' matches the homepage spacing');
      }
      if (path === dashboard) {
        if (width === 320) {
          // Account actions used to wrap just above the narrow phone breakpoint.
          await page.setViewportSize({width:417, height});
          assert.equal(await headerHeight(), homeHeaderHeight, 'Account actions stay on one row at 417px');
          await page.setViewportSize({width, height});
        }
        const vimeo = page.getByRole('button', {name:'Import from Vimeo Coming soon'});
        assert.ok(await vimeo.isDisabled());
        assert.equal(await page.locator('a[href="/setup/vimeo"]').count(), 0);
      }
      if (path.startsWith('/setup/admin')) {
        const chart = page.getByRole('slider', {name:'Daily stream income in UTC'});
        await chart.press('End');
        assert.equal(await chart.getAttribute('aria-valuenow'),'29');
        assert.equal(await chart.getAttribute('aria-valuetext'), await page.locator('.chart-dates strong').first().textContent());
        const directory = page.locator('#directory');
        assert.match(await directory.locator('[aria-sort]').innerText(), path.includes('maker=') ? /Filmmaker net/ : /Stream income/);
        if (path === '/setup/admin') {
          assert.equal(await directory.locator('tbody a').first().textContent(),'mesa@example.test');
          const table = directory.locator('.analytics-table');
          assert.ok(await table.evaluate(node=>node.scrollWidth <= node.clientWidth + 1));
          const more = directory.getByLabel('More columns');
          await more.check();
          assert.ok(await directory.getByRole('columnheader',{name:'Tip card fees'}).isVisible());
          assert.ok(await table.evaluate(region => {
            const headers = [...region.querySelectorAll('thead th')];
            return region.scrollWidth > region.clientWidth && headers.every(th =>
              th.scrollWidth <= th.clientWidth + 1 && th.clientHeight < 3 * parseFloat(getComputedStyle(th).lineHeight));
          }), 'Expanded headers keep whole words inside a horizontally scrollable table');
          if (width === 320) await more.uncheck();
        }
      }
      if (path === '/coming-soon') {
        const posters = page.locator('.poster-studies svg');
        assert.equal(await posters.count(), 5);
        assert.ok(await posters.evaluateAll(items => items.every(svg =>
          [...svg.querySelectorAll('text')].every(text => {
            const box = text.getBBox();
            return box.x >= 0 && box.x + box.width <= svg.viewBox.baseVal.width;
          }))), 'Poster titles fit within their artwork');
        const layout = name => page.getByRole('radio', {name, exact:true});
        const example = page.locator('.study-layout:visible strong');
        assert.ok(await layout('Full poster').isChecked());
        await layout('Full poster').press('ArrowRight');
        assert.ok(await layout('Height limit').isChecked());
        assert.equal(await example.innerText(), '540 × 480 px');
        assert.equal(await page.locator('main').evaluate(node => node.getAnimations({subtree:true}).length), 0);
        await layout('Height limit').press('ArrowRight');
        assert.ok(await layout('Mini').isChecked());
        assert.equal(await example.innerText(), '540 × 304 px');
        await page.locator('label[for="layout-full"]').click();
        assert.equal(await example.innerText(), '540 × 800 px');
        const downloads = page.getByRole('switch', {name:'Allow downloads'});
        const message = page.locator('#download-example');
        assert.equal(await downloads.isChecked(), false);
        assert.match(await message.innerText(), /stream the film/);
        await downloads.press('Space');
        assert.match(await message.innerText(), /keep a screening copy/);
        await downloads.click();
        assert.equal(await downloads.isChecked(), false);
      }
      if (path === '/faq') {
        await page.locator('.faq-demo img').evaluate(image => image.decode());
        const retention = page.getByRole('slider', {name:/Sample audience retention/});
        assert.equal(await retention.getAttribute('aria-valuetext'), '5:00 · 60%');
        await retention.press('ArrowRight');
        assert.equal(await retention.getAttribute('aria-valuetext'), '5:15 · 59%');
        assert.ok(await page.getByRole('table', {name:'Upload limits'}).getByRole('rowheader', {name:'Film',exact:true}).isVisible());
        const option = value => page.getByRole('radio', {name:value, exact:true});
        assert.ok(await option('$5').isChecked());
        await option('$5').press('ArrowRight');
        assert.ok(await option('$10').isChecked());
        const estimate = page.locator('.price-comparison:visible');
        assert.equal(await estimate.count(),1);
        assert.match(await estimate.innerText(), /\$9\.34\s+\$9\.34/);
        await page.locator('label[for="price-99"]').click();
        assert.equal(await estimate.locator('strong').innerText(), '$0.99');
        await page.locator('label[for="price-500"]').click();
        const requests = page.locator('.request-comparison:visible');
        assert.ok(await option('15 min').isChecked());
        assert.match(await requests.innerText(), /33,333 views/);
        await option('15 min').press('ArrowRight');
        assert.ok(await option('45 min').isChecked());
        await page.locator('label[for="watch-90"]').click();
        assert.equal(await requests.count(), 1);
        assert.equal(await requests.locator('tbody tr:last-child td:last-child').innerText(), '$126.00');
        const views = requests.getByRole('columnheader', {name:'Views'});
        assert.ok(await views.evaluate(el => el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight)));
        await page.locator('label[for="watch-15"]').click();
      }
      if (path.startsWith('/admin/')) assert.equal(await page.locator('input[type=email]:visible').count(),1);
      if (path === screening) assert.equal(await page.locator('input[autocomplete=email]').count(),1);
      if (path.includes('&tab=screeners')) {
        const picker = page.getByRole('combobox', {name:'Screening watermark'});
        assert.equal(await picker.inputValue(),'off');
        await picker.selectOption('on');
        assert.equal(await page.locator('[name=askProgress]').count(),0);
        const field = page.getByLabel('Invited emails',{exact:true});
        for (const [address, key] of [['one',','],['two','Space'],['three','Enter']]) {
          await field.fill(address+'@example.test');
          await field.press(key);
          assert.equal(await field.inputValue(),'');
        }
        const list = page.locator('.invite-list');
        const chips = list.getByRole('button');
        assert.equal(await chips.count(),3);
        await field.press('Backspace');
        await list.getByRole('button',{name:'Remove two@example.test'}).click();
        await field.fill('one@example.test, two@example.test\nthree@example.test invalid,');
        assert.equal(await chips.count(),3);
        assert.equal(await field.inputValue(),'invalid');
        assert.equal(await field.evaluate(el=>el.validity.valid),false);
        await field.fill('four@example.test');
        await field.blur();
        assert.equal(await chips.count(),4);
        assert.equal(await field.evaluate(el=>new FormData(el.form).get('emails')),
          'one@example.test,two@example.test,three@example.test,four@example.test');
        const rows = page.locator('[data-guest-progress]');
        const group = page.getByRole('article', {name:'Community screening · Sample data'});
        assert.match(await group.innerText(), /Password required/);
        const secret = group.getByLabel('Screening password', {exact:true});
        assert.equal(await secret.inputValue(), '');
        const show = group.getByRole('button',{name:/Show password/});
        await show.click();
        await secret.waitFor({timeout:5000});
        assert.equal(await secret.inputValue(), 'popcorn');
        assert.ok(await group.getByRole('button',{name:/Copy password/}).isVisible());
        await group.getByRole('button',{name:/Hide password/}).click();
        assert.equal(await secret.inputValue(), '');
        assert.ok(await secret.isHidden());
        if (width === 320) {
          await show.click();
          await secret.waitFor({timeout:5000});
        }
        assert.equal(await group.locator('.guest-access').count(), 0);
        assert.equal(await group.locator('progress').count(), path.includes(program.id) ? 2 : 1);
        assert.match(await group.locator('.metric-strip').textContent(), /Link visits.*Starts.*Avg. watch time/s);
        assert.equal(await rows.count(),3);
        assert.match(await rows.first().textContent(), /2 screenings/);
        assert.equal(await rows.last().textContent(),'No viewing activity');
        assert.equal(await rows.first().locator('progress').count(),path.includes(program.id) ? 2 : 1);
      }
      if (path.includes('film=' + films[0] + '&tab=screeners')) {
        assert.equal(await page.locator('.guest-access code').first().textContent(), link.guests[0].watermarkCode);
        assert.equal(await page.getByRole('button',{name:'Remove access for alex@example.test to Festival'}).count(),1);
      }
      if (path === '/' || path === dashboard) {
        await page.keyboard.press(next);
        assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('href')),'#main');
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'main');
      }
      if (path === '/') {
        const poster = page.locator('.program-bill');
        const mark = page.locator('.brand svg');
        const checkMotion = async expected => {
          for (const art of [poster, mark]) {
            assert.equal(await art.evaluate(el => el.getAnimations({subtree:true}).some(a=>a.playState==='running')), expected);
          }
        };
        assert.ok(await mark.evaluate(svg => svg.getBBox().width > 60));
        await checkMotion(false);
        await page.emulateMedia({reducedMotion:'no-preference'});
        await page.locator('.program-bill.moving').waitFor();
        await checkMotion(true);
        await page.getByRole('button',{name:'Pause animation'}).click();
        await checkMotion(false);
        await page.getByRole('button',{name:'Resume animation'}).click();
        await checkMotion(true);
        await page.emulateMedia({reducedMotion:'reduce'});
        await page.locator('.art-motion').waitFor({state:'hidden'});
        await checkMotion(false);
        const chart = page.getByRole('slider', {name:/Sample audience retention/});
        await chart.press('End');
        assert.equal(await chart.getAttribute('aria-valuetext'), '9:30 · 41%');
        await chart.press('Home');
        assert.equal(await chart.getAttribute('aria-valuetext'), '0:00 · 100%');
        assert.equal(await page.locator('.chart-dates strong').textContent(), '0:00 · 100%');
      }
      if (path === '/faq') {
        // An answer must never start a second question column inside the first.
        for (const [section, content] of [['#countries', 'ul'], ['#costs', 'h3:last-of-type']]) {
          const question = await page.locator(section + ' h2').boundingBox();
          const answer = await page.locator(section + ' p').first().boundingBox();
          const detail = await page.locator(section + ' ' + content).boundingBox();
          assert.ok(Math.abs(detail.x - answer.x) < 1, section + ' aligns with its answer');
          assert.ok(width >= 960 ? answer.x >= question.x + question.width : answer.y >= question.y + question.height,
            section + ' keeps the question and answer separate');
        }
      }
      if (path.startsWith('/setup/settings')) {
        const id = new URL(origin + path).hash || '#storage';
        await page.locator(id + '[role="tabpanel"]').waitFor({state:'visible',timeout:3000});
      }
      const tab = new URL(origin + path).searchParams.get('tab');
      if (width >= 900 && (path === '/setup/settings' || tab === 'details')) {
        // Settings uses buttons. Film and program tabs are links.
        const tabs = page.locator(tab ? 'details[open] .film-navigation a' : '.workspace-sections [role=tab]');
        const hover = [];
        for (const target of [tabs.first(), tabs.nth(1)]) {
          await target.hover();
          hover.push(await target.evaluate(el => {
            const style = getComputedStyle(el);
            return [style.backgroundColor, style.color, style.borderBottom];
          }));
        }
        if (!tab) settingsHover = hover;
        else assert.deepEqual(hover, settingsHover, 'Active and inactive tabs share the same hover styles');
      }
      if (tab) {
        const current = page.locator('details[open] .film-navigation a[aria-current="page"]');
        assert.equal(new URL(await current.getAttribute('href',{timeout:3000}), origin).searchParams.get('tab'),tab);
      }
      if (tab === 'details') {
        const help = page.locator('details[open] button.info-button:visible').first();
        // Reach the first help control through the tab order, including macOS WebKit link navigation.
        await page.locator('details[open] > summary').first().focus({timeout:3000});
        for (let step=0; step<40; step++) {
          await page.keyboard.press(next);
          if (await help.evaluate(el=>el === document.activeElement)) break;
        }
        assert.equal(await help.getAttribute('aria-expanded'),'true');
        const rect = await page.locator('.info-tooltip:visible').boundingBox({timeout:3000});
        assert.ok(rect.x >= 0 && rect.x + rect.width <= width && rect.y >= 0 && rect.y + rect.height <= height);
        await page.keyboard.press('Escape');
        assert.equal(await help.getAttribute('aria-expanded'),'false');
        assert.ok(await help.evaluate(el=>el === document.activeElement));
      }
      await page.evaluate(axe.source);
      const result=await page.evaluate(async()=>{
        const {violations}=await window.axe.run(document, {runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
        const problems=violations.map(v=>[v.id, v.nodes.length, v.nodes[0].target, v.nodes[0].failureSummary]);
        const overflow=document.documentElement.scrollWidth-innerWidth;
        if (overflow>1) problems.push(['Overflow',overflow,[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(-5).map(el=>el.tagName+'.'+el.className)]);
        // Container queries use rem. Check enlarged text separately from the viewport sweep.
        const root = document.documentElement;
        root.style.fontSize = '200%';
        const zoomOverflow = root.scrollWidth - innerWidth;
        if (zoomOverflow > 1) problems.push(['Overflow with enlarged text', zoomOverflow]);
        // Page width alone can miss a chart expanding inside its own scroll area.
        for (const box of document.querySelectorAll('.price-comparison, .request-comparison')) {
          if (!box.clientWidth) continue;
          if (box.scrollWidth > box.clientWidth + 1 ||
              [...box.querySelectorAll('td')].some(cell => cell.scrollWidth > cell.clientWidth + 2))
            problems.push(['Cost comparison overflows with enlarged text', box.className]);
        }
        root.style.removeProperty('font-size');
        return problems;
      });
      for (const issue of result) issues.add(width+' '+path.replace(/[fp]-[a-f0-9-]{36}/g,id=>id[0])+' '+JSON.stringify(issue));
      if (path === '/' && width === 320) {
        // WebKit reported a ResizeObserver loop as the demo changed panels.
        await page.setViewportSize({width:390, height:844});
        await page.getByRole('link',{name:'Try the player'}).click();
        const demo = page.frameLocator('.home-demo iframe');
        await demo.locator('#example-offers').click();
        for (const kind of ['rent','buy']) {
          await demo.locator('#'+kind).click();
          await demo.locator('#demo-confirm').click();
          await demo.getByRole('button',{name:'Watch the full film'}).waitFor();
          if (kind === 'rent') await demo.locator('#example-offers').click();
        }
        await page.getByRole('button',{name:'Close player'}).click();
        await page.locator('.home-demo iframe[src]').waitFor({state:'detached'});
        await page.setViewportSize({width,height});
      }
      if (width === 1280 && path.includes('&tab=screeners')) {
        const programInvitation = path.includes(program.id);
        await page.locator('.screen-create [name=label]').fill('Guest list');
        if (programInvitation) await page.locator('.screen-create [name=password]').fill('jury pass');
        await page.getByRole('button',{name:'Send invitations'}).click();
        const card = page.getByRole('article',{name:'Guest list'});
        await card.waitFor({timeout:5000});
        assert.equal(await card.locator('[data-guest-progress]').count(),4);
        assert.equal(invitations.length, 4);
        assert.equal(await card.locator('[data-copy-screening]').count(), 0);
        assert.equal(await card.locator('[data-show-password]').count(), Number(programInvitation));
        if (programInvitation) {
          await card.getByRole('button',{name:/Show password/}).click();
          const password = card.getByLabel('Screening password');
          await password.waitFor({timeout:5000});
          assert.equal(await password.inputValue(), 'jury pass');
        }
        screeningEmail = invitations[0];
        await page.goto(inbox);
        await page.getByRole('link',{name:'Open screening'}).click();
        if (programInvitation) {
          await page.getByLabel('Password').fill('jury pass');
          await page.getByRole('button',{name:'Open screening'}).click();
        }
        const play = page.getByRole('button',{name:programInvitation ? 'Play program and share progress' : 'Play film and share progress'});
        await play.waitFor({timeout:5000});
        const reload = await page.reload();
        assert.equal(reload.request().method(), 'GET');
        await play.waitFor({timeout:5000});
        assert.equal(new URL(page.url()).hash, '');
        assert.equal(await page.locator('input[type=email]').count(),0);
      }
    }
    for (const link of links) {
      const [path, id] = link.split('#');
      if (canonical(path)) assert.ok(anchors.get(path).has(id), 'Missing public anchor ' + link);
    }
    // Already shared guest lists keep working without a new invitation blast.
    for (const invitation of [link, programLink]) {
      const url = origin + '/s/' + invitation.token + '/';
      await page.goto(url);
      screeningEmail = undefined;
      await page.getByLabel('Invited email').fill('sam@example.test');
      await page.getByRole('button',{name:'Email me a link'}).click();
      await page.getByRole('heading',{name:'Check your inbox'}).waitFor();
      await page.goto(inbox);
      await page.getByRole('link',{name:'Open screening'}).click();
      const play = invitation === link ? 'Play film' : 'Play program';
      await page.getByRole('button',{name:play+' and share progress'}).waitFor();
      assert.equal(page.url(), url);
      assert.equal(await page.getByRole('checkbox').count(),0);
    }
    await context.close();
  }
  for(const issue of issues)console.error(issue);
  assert.equal(issues.size,0);
  console.log('Passed metadata, WCAG rule, width and 200% text checks on '+(routes.length+privateRoutes.length)+' public and signed-in views across three screen sizes, both themes and keyboard checks.');
} finally {
  await browser?.close();
  await new Promise(resolve=>app.close(resolve));
  setup.close();
  await rm(directory,{recursive:true,force:true});
}
