// Run in a disposable workspace. No network access or live provider credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import axe from 'axe-core';
import { chromium, firefox, webkit } from 'playwright';
import { makeServer } from '../src/server.js';
import { createScreeningLink } from '../src/screening-links.js';
import { createSetup } from '../src/setup.js';

const directory = await mkdtemp(join(tmpdir(), 'stream-quality-'));
const env = {STREAM_TURNSTILE_SITE_KEY:'test', STREAM_TURNSTILE_SECRET_KEY:'test',
  RESEND_API_KEY:'test', STREAM_RECOVERY_FROM:'sender@example.test'};
const setup = await createSetup({ directory, env, stripe:{configured:false} });
const app = await makeServer(null, {setup, screenerStore:setup.store, demoEnv:{}, mode:'test'});
let browser;
try {
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + app.address().port;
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
  store.saveProgram(owner,program.id,{...program,title:'Double feature',rights,
    members:films.map(filmId=>({filmId,role:'film'}))},program.version);
  await createScreeningLink(store, owner, {id:films[0],revision:'1',rights}, {
    label:'Festival', days:7, password:'Screening pass', emails:'guest@example.test', limit:1, scope:'person'
  });
  const [link] = store.screeningLinks(owner, films[0]);
  const screening = '/s/' + link.token + '/';
  const dashboard = '/setup/dashboard';
  const routes = ['/', '/faq', '/privacy', '/admin/sign-up', '/admin/sign-in', '/setup/agreement/pilot-v1', '/example/market-street', screening];
  const privateRoutes = [dashboard, '/setup/dashboard/new', '/setup/settings', '/setup/settings#payments',
    '/setup/settings?section=coupons#coupons', '/setup/vimeo'];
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
    page.on('pageerror',error=>issues.add('Browser error '+error.message));
    for (const path of [...routes,...privateRoutes]) {
      if (path===dashboard) await context.addCookies([{name:'stream_setup',url:origin,value:token}]);
      const res=await page.goto(origin+path);
      if (res) assert.equal(res.status(),200,path);
      if (path.startsWith('/admin/')) assert.equal(await page.locator('input[type=email]:visible').count(),1);
      if (path === screening) assert.equal(await page.locator('input[autocomplete=email]').count(),1);
      if (path.includes('film=' + films[0] + '&tab=screeners')) {
        assert.equal(await page.getByRole('button',{name:'Remove access for guest@example.test to Festival'}).count(),1);
      }
      if (path === '/' || path === dashboard) {
        await page.keyboard.press(next);
        assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('href')),'#main');
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'main');
      }
      if (path.startsWith('/setup/settings')) {
        const id = new URL(origin + path).hash || '#storage';
        await page.locator(id + '[role="tabpanel"]').waitFor({state:'visible',timeout:3000});
      }
      const tab = new URL(origin + path).searchParams.get('tab');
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
        return problems;
      });
      for (const issue of result) issues.add(width+' '+path.replace(/[fp]-[a-f0-9-]{36}/g,id=>id[0])+' '+JSON.stringify(issue));
    }
    await context.close();
  }
  for(const issue of issues)console.error(issue);
  assert.equal(issues.size,0);
  console.log('Passed WCAG rule scans and width checks on '+(routes.length+privateRoutes.length)+' public and signed-in views across three screen sizes, both themes and keyboard checks.');
} finally {
  await browser?.close();
  await new Promise(resolve=>app.close(resolve));
  setup.close();
  await rm(directory,{recursive:true,force:true});
}
