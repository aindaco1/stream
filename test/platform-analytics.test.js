import { DatabaseSync } from 'node:sqlite';
import { rentalReference } from '../src/rental-reference.js';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { platformSample } from './fixtures/platform-sample.js';
import { createSetupStore } from '../src/setup-store-core.js';
import { renderPlatformDashboard } from '../src/setup-view.js';
import { makeServer } from '../src/server.js';
import { createSetup } from '../src/setup.js';

test('rank the full directory by confirmed tips or filmmaker earnings and scope charts to one library', t => {
  const db = new DatabaseSync(':memory:');
  const store = createSetupStore(db, Buffer.alloc(32), 'test', fn => fn());
  t.after(() => db.close());
  assert.equal(store.platformReport(null).total.income, 0);
  for (let n=0; n<26; n++) store.invite('A' + String(n).padStart(2,'0'));
  platformSample(db, store);
  const top = store.platformReport(null);
  assert.equal(top.rows.length, 25);
  for (const limit of ['50', '100', 'all']) {
    const expanded = store.platformReport(null, 2, 'name', limit);
    assert.equal(expanded.page, 1);
    assert.equal(expanded.rows.length, 31);
    assert.deepEqual(expanded.total, top.total);
    assert.match(renderPlatformDashboard('csrf', expanded), new RegExp('data-report-rows="' + limit + '"'));
  }
  assert.equal(store.platformReport(null, 1, 'name', '-1').rows.length, 25);
  assert.equal(top.rows[0].label, 'mesa@example.test');
  assert.equal(top.rows[0].programs, 1);
  const next = store.platformReport(null, 2);
  assert.equal(next.rows.length, 6);
  assert.deepEqual(next.total, top.total);
  assert.equal(store.platformReport(null, 1, 'name').rows[0].name, 'A00');
  assert.equal(store.platformReport(null, 1, 'bad sort').sort, 'income');
  const earnings = store.platformReport(null, 1, 'netRevenue');
  assert.equal(earnings.rows[0].name, 'saltbox');
  const maker = store.platformReport('mesa');
  assert.equal(maker.total.income, top.rows[0].income);
  assert.equal(maker.total.netRevenue, top.rows[0].netRevenue);
  assert.equal(maker.rows.length, 3);
  assert.ok(maker.rows.some(row => row.id.startsWith('p-') && row.income > 0));
  assert.equal(maker.days.length, 30);
  assert.equal(maker.days[0].day, maker.start);
  const series = report => report.days.reduce((n, day) => n + day.income, 0);
  assert.ok(series(maker) > 0 && series(maker) < series(top));
  assert.equal(series(maker), db.prepare(`SELECT SUM(tipAmount - tipTaxCents - tipCardFeeCents - taxBasicFeeCents + filmTaxFeeCents)
    AS tips FROM viewer_test_orders WHERE owner='mesa' AND paidAt>=?`).get(maker.start * 86400).tips);
  const markup = renderPlatformDashboard('test', earnings);
  assert.match(markup, /page=2&amp;sort=netRevenue#directory/);
  assert.match(markup, /maker=saltbox&amp;sort=netRevenue/);
  const fragment = renderPlatformDashboard('test', maker, true, 'live');
  assert.doesNotMatch(fragment, /saltbox|<form|<iframe|name="csrf"/);
  assert.equal(fragment.match(/class="bar-value"/g).length, 60);
  assert.match(fragment, /data-directory/);
  const order = db.prepare("SELECT orderId FROM viewer_test_orders WHERE owner='mesa' AND tipAmount>0 ORDER BY paidAt DESC LIMIT 1").get();
  const change = db.prepare("UPDATE viewer_test_orders SET disputeStatus=?, refundedAmount=? WHERE orderId=?");
  change.run('needs_response',0,order.orderId);
  const disputed = store.platformReport('mesa');
  assert.equal(disputed.total.excludedTips,1);
  assert.ok(series(disputed) < series(maker));
  change.run('won',0,order.orderId);
  assert.equal(store.platformReport('mesa').total.income, maker.total.income);
  change.run(null,1,order.orderId);
  assert.equal(store.platformReport('mesa').total.income, disputed.total.income);
});

test('operator-only analytics has its own invitations, session, directory and sign-out', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stream-admin-'));
  const contacts = [];
  const setup = await createSetup({ directory, env: {}, viewerCheckout:{
    async rentalCustomer(id) { contacts.push(id); return 'viewer@example.test'; }
  }});
  const { store } = setup;
  const app = await makeServer(null, { setup });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    setup.close();
    await rm(directory, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + app.address().port;
  const get = (path, cookie = '') => fetch(origin + path, { redirect: 'manual', headers: { Cookie: cookie } });
  const post = (path, data, cookie = '') => fetch(origin + path, { method: 'POST', redirect: 'manual',
    headers: { Origin: origin, Cookie: cookie }, body: new URLSearchParams(data) });
  const maker = store.invite('Owner');
  const admin = store.invite('Owner', 'admin');
  for (let i = 0; i < 25; i++) store.invite('Zero films ' + String(i).padStart(2,'0'));
  assert.equal((await get('/setup/admin')).headers.get('location'), '/admin/sign-in');
  assert.equal((await post('/setup/sign-in', { code: admin })).status, 401);
  assert.equal((await post('/setup/admin/sign-in', { code: maker })).status, 401);
  const filmmaker = await post('/setup/sign-in', { code: maker });
  const ordinaryCookie = filmmaker.headers.get('set-cookie').split(';')[0];
  const ordinaryAsAdmin = ordinaryCookie.replace('stream_setup=', 'stream_admin=');
  assert.equal((await get('/setup/admin', ordinaryAsAdmin)).status, 303);

  const login = await post('/setup/admin/sign-in', { code: admin });
  assert.equal(login.status, 303);
  assert.equal(login.headers.get('location'), '/setup/admin');
  const header = login.headers.get('set-cookie');
  assert.match(header, /Path=\/setup\/admin/i);
  assert.match(header, /HttpOnly/i);
  const cookie = header.split(';')[0];
  assert.equal((await post('/setup/admin/sign-in', { code: admin })).status, 401);
  assert.equal((await get('/setup/dashboard', cookie.replace('stream_admin=', 'stream_setup='))).status, 303);
  const home = await get('/setup/admin', cookie);
  assert.equal(home.status, 200);
  const page = await home.text();
  assert.match(page, /26 filmmakers/);
  assert.match(page, /Page 1 of 2/);
  assert.doesNotMatch(page, /Zero films 24/);
  assert.match(await (await get('/setup/admin?page=999', cookie)).text(), /Zero films 24/);
  assert.equal((await get('/setup/admin?maker=Missing', cookie)).status, 404);
  assert.match(await (await get('/setup/admin?maker=Owner', cookie)).text(), /0 films/);
  assert.equal((await post('/setup/admin', {}, cookie)).status, 404);
  assert.equal((await post('/setup/admin/sign-out', { csrf: 'wrong' }, cookie)).status, 403);
  const { csrf } = store.session(cookie.split('=')[1], 'admin');
  const refresh = csrf => fetch(origin + '/setup/admin?sort=netRevenue', {
    headers:{Cookie:cookie, 'X-Stream-Analytics':csrf}
  });
  assert.equal((await refresh('wrong')).status,401);
  const update = await refresh(csrf);
  assert.equal(update.headers.get('X-Stream-Analytics'),'1');
  assert.doesNotMatch(await update.text(), /<form|<iframe|name="csrf"/);
  const lookup = '/setup/admin/watermark';
  const code = rentalReference('film','order');
  assert.match(page,/Rental watermark lookup/);
  assert.equal((await post(lookup,{code,csrf},ordinaryAsAdmin)).status,401);
  assert.equal((await post(lookup,{code,csrf:'invalid'},cookie)).status,403);
  assert.equal((await post(lookup,{code:'123XYZ',csrf},cookie)).status,400);
  assert.equal((await fetch(origin+lookup,{method:'POST',headers:{Cookie:cookie,Origin:'https://elsewhere.example'},
    body:new URLSearchParams({code,csrf})})).status,403);
  assert.match(await (await post(lookup,{code,csrf},cookie)).text(),/No paid rental matches/);
  const db = new DatabaseSync(join(directory,'setup.sqlite'));
  const insert = db.prepare(`INSERT INTO viewer_test_orders(tokenHash,orderId,filmId,owner,account,scope,revision,platform,title,origin,
    createdAt,kind,paidAt,intentId,rentalReference) VALUES(?,?,'film','Maker','acct','film','1','platform','Film',?,1,?,1,?,?)`);
  for (let i=0;i<101;i++) insert.run('digest'+i,'old'+i,origin,'rent','pi_old'+i,null);
  insert.run('digest','order',origin,'rent','pi_synthetic',null);
  insert.run('buy','buyer',origin,'buy','pi_purchase',code);
  assert.match(await (await post(lookup,{code,csrf},cookie)).text(),/Continue lookup/);
  assert.deepEqual(contacts,[]);
  const match = await post(lookup,{code:code.toLowerCase(),csrf},cookie);
  assert.match(match.headers.get('cache-control'),/no-store/);
  assert.match(await match.text(),/viewer@example.test/);
  assert.deepEqual(contacts,['order']);
  insert.run('other','another',origin,'rent','pi_collision',code);
  const ambiguous = await (await post(lookup,{code,csrf},cookie)).text();
  assert.match(ambiguous,/Several rentals share/);
  assert.match(ambiguous,/pi_synthetic/);
  assert.match(ambiguous,/pi_collision/);
  assert.doesNotMatch(ambiguous,/viewer@example.test|pi_purchase/);
  assert.deepEqual(contacts,['order']);
  db.close();
  assert.equal((await post('/setup/admin/sign-out', { csrf }, cookie)).status, 303);
  assert.equal((await get('/setup/admin', cookie)).status, 303);
  assert.equal((await get('/setup/dashboard', ordinaryCookie)).status, 200);
});

test('live super-admin fee review and monthly sales use authenticated reports and CSRF-protected forms', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stream-admin-fee-'));
  const publicOrigin = 'https://stream.example';
  let checks = 0, header, reportStatus = 'pending';
  const reportFetch = async (target,options) => {
    const url = new URL(target);
    if (options.method === 'POST') {
      header = options.body.getAll('parameters[columns][]').join(',');
      return Response.json({id:'frr_month'});
    }
    if (url.pathname.endsWith('/frr_month')) return Response.json({id:'frr_month',livemode:true,report_type:'tax.itemized_export.1',
      parameters:{interval_start:1793512800,interval_end:1796108400,timezone:'America/Denver'},status:reportStatus,result:{id:'file_month'}});
    if (url.hostname === 'files.stripe.com') return new Response(header);
    assert.equal(url.pathname,'/v1/refunds');
    return Response.json({object:'list',data:[],has_more:false});
  };
  const setup = await createSetup({directory,env:{VIMEO_CLIENT_ID:'staged',VIMEO_CLIENT_SECRET:'staged',STRIPE_CONNECT_LIVE:'1',STREAM_PUBLIC_ORIGIN:publicOrigin,STREAM_VIEWER_ORIGIN:'https://watch.example'},
    reportFetch,viewerCheckout:{platformId:async () => {checks++;return 'acct_platform';}}});
  const app=await makeServer(null,{setup});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>app.close(resolve));setup.close();await rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+app.address().port;
  const admin=setup.store.signIn(setup.store.invite('Reviewer','admin'),'admin');
  const account = setup.store.signIn(setup.store.invite('Filmmaker'));
  const filmmaker = { Cookie:'stream_setup='+account };
  const dashboard = await (await fetch(base+'/setup/dashboard',{headers:filmmaker})).text();
  assert.match(dashboard,/disabled>Import from Vimeo <small>Coming soon/);
  assert.doesNotMatch(dashboard, /href="\/setup\/vimeo"/);
  assert.match(await (await fetch(base+'/setup/vimeo',{headers:filmmaker})).text(), /Vimeo import is coming soon/);
  assert.equal((await fetch(base+'/setup/vimeo',{method:'POST',headers:{...filmmaker,Origin:base},
    body:new URLSearchParams({csrf:setup.store.session(account).csrf,action:'connect'})})).status,503);
  const maker=setup.store.signIn(setup.store.invite('Maker'));
  const path='/setup/admin/tax-fees';
  const post=(cookie,csrf,origin=base)=>fetch(base+path,{method:'POST',redirect:'manual',headers:{Origin:origin,Cookie:cookie},
    body:new URLSearchParams({csrf,charge:'x',report:'y'})});
  assert.equal((await post('','')).status,401);
  assert.equal((await post('stream_admin='+maker,'x')).status,401);
  assert.equal((await post('stream_admin='+admin,'x')).status,403);
  const csrf=setup.store.session(admin,'admin').csrf;
  assert.equal((await post('stream_admin='+admin,csrf,'https://another.example')).status,403);
  assert.equal(checks,0);
  const page=await fetch(base+path,{headers:{Cookie:'stream_admin='+admin}});
  assert.equal(page.status,200);
  assert.match(await page.text(),/No fees are waiting/);
  assert.equal((await post('stream_admin='+admin,csrf)).status,422);
  const monthly = '/setup/admin/monthly-sales';
  const start = (cookie,token) => fetch(base+monthly,{method:'POST',redirect:'manual',headers:{Cookie:cookie,Origin:base},
    body:new URLSearchParams({csrf:token,month:'2026-11'})});
  assert.equal((await start('stream_admin='+maker,csrf)).status,401);
  assert.equal((await start('stream_admin='+admin,'wrong')).status,403);
  const reportHome = await fetch(base+'/setup/admin',{headers:{Cookie:'stream_admin='+admin}});
  assert.match(await reportHome.text(),/Reconcile sales/);
  assert.equal((await fetch(base+monthly+'?month=bad',{headers:{Cookie:'stream_admin='+admin}})).status,400);
  const headers = {Cookie:'stream_admin='+admin};
  const launched = await start(headers.Cookie,csrf);
  assert.equal(launched.status,303);
  const url = base + launched.headers.get('location');
  assert.equal((await fetch(url,{headers})).status,202);
  reportStatus = 'succeeded';
  assert.match(await (await fetch(url,{headers})).text(),/No paid Stream sales or successful refunds/);
  const download = await fetch(url+'&format=csv',{headers});
  assert.equal(download.status,200);
  assert.match(download.headers.get('content-disposition'),/stream-sales-2026-11.csv/);
  assert.match(await download.text(),/Zero-tax orders/);
  const overdue = await fetch(base+path+'?overdue=1',{headers:{Cookie:'stream_admin='+admin}});
  assert.match(await overdue.text(),/No overdue Stripe Tax fees/);
  const ledger = new DatabaseSync(join(directory,'setup.sqlite'));
  try {
    ledger.exec(`INSERT INTO viewer_test_orders(tokenHash,orderId,filmId,owner,account,scope,revision,platform,title,origin,
      createdAt,paidAt,intentId,chargeId,chargedTotalCents,taxCents,taxPolicy,taxBasicFeeCents)
      VALUES('test','overdue','film','Maker','acct_maker','film','cut','acct_platform','Film','https://stream.example',
      1,unixepoch()-5*86400,'pi_old','ch_old',100,0,'marketplace-v1',NULL)`);
    const alert = await fetch(base+'/setup/admin',{headers:{...headers,'X-Stream-Analytics':csrf}});
    assert.match(await alert.text(),/1 filmmaker transfer has waited over four days/);
    const review = await fetch(base+path+'?overdue=1',{headers});
    assert.match(await review.text(),/dashboard.stripe.com\/payments\/pi_old/);
    ledger.exec("UPDATE viewer_test_orders SET refundedAmount=100 WHERE orderId='overdue'");
    const cleared = await fetch(base+'/setup/admin',{headers});
    assert.doesNotMatch(await cleared.text(),/Review overdue fees/);
  } finally { ledger.close(); }
  const report = '/setup/admin/new-mexico.csv?month=2026-11';
  assert.equal((await fetch(base+report,{headers:{Cookie:'stream_admin='+maker},redirect:'manual'})).status,303);
  const csv = await fetch(base+report,{headers:{Cookie:'stream_admin='+admin}});
  assert.equal(csv.status,200);
  assert.equal(csv.headers.get('cache-control'),'no-store');
  assert.match(csv.headers.get('content-disposition'),/stream-nm-2026-11.csv/);
  assert.match(await csv.text(),/nm_reporting_location/);
});
