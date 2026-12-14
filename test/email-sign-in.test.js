import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { agreementFor, agreementPath, agreementVersion } from '../src/filmmaker-agreement.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSetup } from '../src/setup.js';
import { makeServer } from '../src/server.js';
import { readSessionCookie, sessionCookieName } from '../src/workspace-access.js';

test('workspace cookies must identify a single session for each role', () => {
  for (const secure of [true, false]) {
    for (const role of ['admin', 'filmmaker']) {
      const name = sessionCookieName(role, secure);
      const read = header => readSessionCookie(header, role, secure);
      assert.equal(read('other=unused; ' + name + '=one'), 'one');
      assert.equal(read(name + '=one; ' + name + '=two'), null);
      assert.equal(read(name + '=%zz'), null);
      assert.equal(read('other=unused'), undefined);
    }
  }
});

async function fixture(t, env = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'stream-login-'));
  const messages = [];
  const actions = [];
  const setup = await createSetup({directory, env:{RESEND_API_KEY:'fixture',STREAM_RECOVERY_FROM:'film@example.test',
    STREAM_TURNSTILE_SECRET_KEY:'secret',STREAM_TURNSTILE_SITE_KEY:'public',...env},
    verifyChallenge:async (_req,_env,token,options) => {
      actions.push(options.action);
      return token === 'verified' ? {ok:true} : {ok:false,status:400};
    },
    mailFetch:async (_url,req) => { messages.push(JSON.parse(req.body)); return new Response('{}'); }
  });
  const app = await makeServer(null,{setup});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  t.after(async () => { await new Promise(resolve=>app.close(resolve)); setup.close(); await rm(directory,{recursive:true,force:true}); });
  const origin = 'http://127.0.0.1:' + app.address().port;
  const post = (path,data,source=origin) => fetch(origin+path,{method:'POST',redirect:'manual',headers:{Origin:source},body:new URLSearchParams(data)});
  const request = (path,email,token='verified',source) => post(path+'/request',{email,'cf-turnstile-response':token},source);
  return { setup, messages, actions, origin, directory, post, request };
}

test('email login requires a verified challenge and an enrolled address for that role', async t => {
  const { setup, messages, actions, origin, post, request } = await fixture(t);
  const path = '/admin/sign-in';
  const addresses = ['maker@example.test','operator@example.test'];
  for (const [i,email] of addresses.entries()) {
    const role = i ? 'admin' : 'filmmaker';
    setup.store.invite('Pilot',role);
    setup.store.enrollLogin('Pilot',role,addresses[i]);
    assert.throws(()=>setup.store.enrollLogin('Pilot',role,'other@example.test'));
    assert.equal((await request(path,addresses[i],'verified','https://other.example')).status,403);
    assert.equal((await request(path,addresses[i],'')).status,400);
    const unknown = await (await request(path,'unregistered@example.test')).text();
    assert.equal(messages.length,i);
    const known = await (await request(path,addresses[i].toUpperCase())).text();
    assert.equal(known,unknown);
    await request(path,addresses[i]);
    assert.equal(messages.length,i+1);
    assert.equal(actions.at(-1),'stream_signin');
    assert.deepEqual(messages[i].to,[email]);
    for (const body of [messages[i].text, messages[i].html]) {
      assert.match(body, /works once and expires in 15 minutes/);
      assert.match(body, /ignore this email/);
    }
    const link = new URL(messages[i].text.match(/http:\S+/)[0]);
    assert.equal(link.origin,origin);
    assert.equal(link.pathname,path);
    assert.equal(link.search,'');
    const code = new URLSearchParams(link.hash.slice(1)).get('magic-link');
    assert.equal((await fetch(link)).status,200);
    assert.equal((await post(i ? '/setup/sign-in' : '/setup/admin/sign-in',{code})).status,401);
    const signedIn = await post(path,{code,audience:'admin'});
    assert.equal(signedIn.headers.get('location'), i ? '/setup/admin' : '/setup/dashboard');
    assert.equal(signedIn.status,303);
    assert.match(signedIn.headers.get('set-cookie'),/HttpOnly/);
    assert.equal((await post(path,{code})).status,401);
  }
});

test('an enrolled admin address takes priority even when it also belongs to a filmmaker', async t => {
  const {setup, messages, request, post} = await fixture(t);
  const address = 'dual@example.test';
  setup.store.enrollLogin('Maker', 'filmmaker', address);
  setup.store.enrollLogin('Operator', 'admin', address);
  await post('/admin/sign-up/request', {email: address, agreement: agreementVersion, 'cf-turnstile-response':'verified'});
  await request('/admin/sign-in', address);
  assert.equal(messages.length, 1);
  const link = new URL(messages[0].text.match(/http:\S+/)[0]);
  assert.equal(link.pathname, '/admin/sign-in');
  const code = new URLSearchParams(link.hash.slice(1)).get('magic-link');
  const response = await post(link.pathname, {code});
  assert.equal(response.headers.get('location'), '/setup/admin');
  assert.match(response.headers.get('set-cookie'), /stream_admin=.*Path=\/setup\/admin/);
});

test('public signup creates one filmmaker after verifying the email for the accepted agreement', async t => {
  const { directory, messages, origin, actions, post, setup } = await fixture(t);
  const db = new DatabaseSync(join(directory, 'setup.sqlite'));
  t.after(() => db.close());
  const signup = '/admin/sign-up';
  const home = await fetch(origin + '/');
  assert.equal(home.url, origin + '/');
  const markup = await home.text();
  assert.match(markup, /Rent your film/);
  assert.doesNotMatch(markup, /name="email"|data-sitekey=/);
  const clip = await fetch(origin + '/market-street-excerpt.mp4', { headers: { Range: 'bytes=0-1' } });
  assert.equal(clip.status, 206);
  assert.equal((await clip.arrayBuffer()).byteLength, 2);
  assert.match(await (await fetch(origin + agreementPath)).text(), /no ownership, distribution rights, exclusivity or royalties/);
  const fields = {email:'New@Example.test', agreement:agreementVersion, 'cf-turnstile-response':'verified'};
  const submit = (overrides, source) => post(signup + '/request', {...fields, ...overrides}, source);
  assert.equal((await submit({agreement:''})).status, 400);
  assert.equal((await submit({agreement:'old-version'})).status, 400);
  assert.equal((await submit({'cf-turnstile-response':''})).status, 400);
  assert.equal((await submit({},'https://other.example')).status, 403);
  assert.equal(messages.length, 0);
  const confirmation = await (await submit({})).text();
  const pending = db.prepare('SELECT email, version, requestedAt FROM signup_links').get();
  assert.equal(pending.version, agreementVersion);
  assert.match(confirmation, /Check your inbox/);
  assert.equal(await (await submit({})).text(), confirmation);
  assert.deepEqual(messages[0].to, ['new@example.test']);
  assert.equal(messages.length, 1);
  assert.equal(actions.at(-1), 'stream_signup');
  const link = new URL(messages[0].text.match(/http:\S+/)[0]);
  const code = new URLSearchParams(link.hash.slice(1)).get('magic-link');
  assert.equal(link.pathname, signup);
  assert.equal((await fetch(link)).headers.has('set-cookie'), false);
  assert.equal((await post('/setup/admin/sign-in', {code})).status, 401);
  assert.equal((await post('/setup/sign-in', {code})).status, 401);
  assert.equal((await post(signup, {code,agreement:'old-version'})).status, 401);
  assert.equal(db.prepare('SELECT count(*) AS n FROM makers').get().n, 0);
  const responses = await Promise.all([1,2].map(() => post(signup,{code,agreement:agreementVersion})));
  assert.deepEqual(responses.map(r => r.status).sort(), [303,401]);
  const cookie = responses.find(r => r.status === 303).headers.get('set-cookie').split(';')[0];
  const receipt = db.prepare('SELECT * FROM filmmaker_agreements').get();
  assert.equal(receipt.email,'new@example.test');
  assert.equal(receipt.requestedAt, pending.requestedAt);
  assert.equal(receipt.version,agreementVersion);
  assert.ok(receipt.confirmedAt >= receipt.requestedAt);
  assert.ok(setup.store.maker(receipt.owner));
  assert.notEqual(receipt.owner, receipt.email);
  assert.equal((await fetch(origin+'/setup/home',{headers:{cookie},redirect:'manual'})).headers.get('location'), '/setup/dashboard');
  assert.match(await (await fetch(origin+'/setup/dashboard',{headers:{cookie}})).text(), /Signed in as new@example.test/);
  assert.equal((await fetch(origin+'/setup/admin',{headers:{cookie},redirect:'manual'})).headers.get('location'), '/admin/sign-in');

  setup.store.enrollLogin('Original filmmaker','filmmaker','existing@example.test');
  assert.equal(await (await submit({email:'EXISTING@example.test'})).text(),confirmation);
  const returning = new URL(messages.at(-1).text.match(/http:\S+/)[0]);
  assert.equal(returning.pathname, '/admin/sign-in');
  const access = await post(returning.pathname,{code:new URLSearchParams(returning.hash.slice(1)).get('magic-link')});
  const session = access.headers.get('set-cookie').split(';')[0].split('=')[1];
  assert.equal(setup.store.session(session).owner,'Original filmmaker');
  assert.equal(db.prepare('SELECT count(*) AS n FROM makers').get().n,2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM filmmaker_agreements').get().n,1);
  const expired = setup.store.requestSignup('expired@example.test',agreementVersion);
  db.prepare('UPDATE signup_links SET expires=0 WHERE email=?').run(expired.email);
  assert.equal(setup.store.confirmSignup(expired.code,agreementVersion),undefined);
  assert.equal(db.prepare('SELECT count(*) AS n FROM makers').get().n,2);
});


test('live signup requires the live terms, preserves the previous edition and sends an HTTPS confirmation', async t => {
  const {origin, post, messages, directory} = await fixture(t, {
    STRIPE_CONNECT_LIVE:'1', STREAM_PUBLIC_ORIGIN:'https://stream.example', STREAM_VIEWER_ORIGIN:'https://watch.stream.example'
  });
  const live = agreementFor('live');
  const home = await (await fetch(origin + '/')).text();
  assert.match(home, /Sign up for free/);
  const signup = await (await fetch(origin + '/admin/sign-up')).text();
  assert.ok(signup.includes(live.path));
  assert.doesNotMatch(home, /test payments/);
  const faq = await (await fetch(origin + '/faq')).text();
  assert.ok(faq.includes(live.path));
  const soon = await (await fetch(origin + '/coming-soon')).text();
  assert.match(soon, /<h1>Coming Soon<\/h1>/);
  assert.match(soon, /id="devices".*Sample report.*iPad.*Last watched.*% watched/s);
  assert.match(soon, /id="downloads".*Allow downloads.*last download.*totals only/s);
  assert.match(soon, /id="comments".*private note/s);
  assert.match(soon, /Available now.*Cloudflare R2.*Planned first.*Amazon S3/s);
  assert.doesNotMatch(faq, /test cards|sandbox policy|test payments/);
  const agreement = await (await fetch(origin + live.path)).text();
  assert.match(agreement, /charged real money/);
  const current = await (await fetch(origin + '/terms')).text();
  assert.equal(live.version,'filmmaker-v3');
  assert.ok(current.includes(live.render()));
  assert.ok(agreement.includes(live.render()));
  const providers = await (await fetch(origin + '/subprocessors')).text();
  assert.match(providers, /Cloudflare.*Resend.*Stripe.*University of New Mexico.*Vimeo/s);
  for (const page of [home,signup,faq,soon,agreement,current,providers]) {
    assert.doesNotMatch(page, /github\.com|Stream is open source|Privacy choices/i);
    const footer = page.split('<footer')[1];
    for (const href of ['/coming-soon','/terms','/privacy','/subprocessors']) assert.ok(footer.includes('href="' + href + '"'));
  }
  for (const version of ['filmmaker-v2','filmmaker-test-v2']) {
    const previous = await (await fetch(origin + '/setup/agreement/' + version)).text();
    assert.match(previous, /Version 2 · December 13, 2026/);
    assert.doesNotMatch(previous, /Version 3/);
    assert.equal((await post('/setup/sign-up/request',{email:'maker@example.test',agreement:version,'cf-turnstile-response':'verified'})).status,400);
  }
  assert.match(agreement, /we cover the extra card and tax calculation fees/);
  assert.match(agreement, /invited viewer’s screening progress/);
  for (const page of [home, signup, faq, agreement, await (await fetch(origin + '/privacy')).text()]) {
    assert.doesNotMatch(page, /\b(pilot|beta|waitlist)\b|invite.only/i);
  }
  for (const [version, label] of [['pilot-live-v1','Live pilot edition 1'], ['pilot-v1','Pilot edition 1']]) {
    const old = await fetch(origin + '/setup/agreement/' + version);
    assert.equal(old.status, 200);
    assert.ok((await old.text()).includes(label + ' · November 21, 2026'));
    const stale = {email:'maker@example.test', agreement:version, 'cf-turnstile-response':'verified'};
    assert.equal((await post('/setup/sign-up/request',stale)).status,400);
  }
  assert.equal(messages.length, 0);
  assert.match(await (await fetch(origin + agreementPath)).text(), /Stripe test payments/);
  const fields = {email:'maker@example.test', agreement:agreementVersion, 'cf-turnstile-response':'verified'};
  assert.equal((await post('/setup/sign-up/request',fields)).status,400);
  assert.equal((await post('/setup/sign-up/request',{...fields,agreement:live.version})).status,200);
  const link = new URL(messages[0].text.match(/https:\S+/)[0]);
  assert.equal(link.origin,'https://stream.example');
  const code = new URLSearchParams(link.hash.slice(1)).get('magic-link');
  assert.equal((await post('/setup/sign-up',{agreement:agreementVersion,code})).status,401);
  assert.equal((await post('/setup/sign-up',{agreement:'pilot-live-v1',code})).status,401);
  assert.equal((await post('/setup/sign-up',{agreement:live.version,code})).status,303);
  const db = new DatabaseSync(join(directory,'setup.sqlite'),{readOnly:true});
  try { assert.equal(db.prepare('SELECT version FROM filmmaker_agreements').get().version,live.version); }
  finally { db.close(); }
});

test('live workspace refuses rehearsal media, insecure origin configuration and dummy challenges', async t => {
  const directory = await mkdtemp(join(tmpdir(),'stream-live-config-'));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const env = {STRIPE_CONNECT_LIVE:'1',STREAM_PUBLIC_ORIGIN:'https://stream.example',STREAM_VIEWER_ORIGIN:'https://watch.stream.example'};
  await assert.rejects(createSetup({directory,env:{...env,STREAM_VIEWER_ORIGIN:'http://example.test'}}),/HTTPS/);
  await assert.rejects(createSetup({directory,env:{...env,STREAM_TURNSTILE_SITE_KEY:'1x00000000000000000000AA'}}),/production Turnstile/);
  await assert.rejects(makeServer(() => {},{mode:'live'}),/rehearsal films/);
});
