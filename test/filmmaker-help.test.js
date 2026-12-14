import assert from 'node:assert/strict';
import test from 'node:test';
import { filmmakerHome } from '../src/filmmaker-home.js';
import { privacyPage } from '../src/privacy-policy.js';
import { canImportVimeo, renderFilmmakerFaq } from '../src/filmmaker-help.js';
import { renderSettingsPage, renderStripeCountryForm } from '../src/setup-view.js';
import { payoutCountryOptions } from '../src/payout-countries.js';

test('Vimeo launch needs both credentials and explicit opt-in', () => {
  const env = { VIMEO_CLIENT_ID:'id', VIMEO_CLIENT_SECRET:'secret' };
  assert.equal(canImportVimeo(env), false);
  assert.equal(canImportVimeo({ ...env, STREAM_VIMEO_ENABLED:'1' }), true);
  assert.equal(canImportVimeo({ STREAM_VIMEO_ENABLED:'1' }), false);
});

test('FAQ matches the filmmaker country selector and explains payouts', () => {
  const form = renderStripeCountryForm('csrf', 'new');
  const selection = [...form.matchAll(/<option value="([A-Z]{2})"/g)].map(match => match[1]).sort();
  assert.equal(selection.join(' '), 'AT BE BG CA CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IT LI LT LU LV MT NL NO PL PT RO SE SI SK US');
  const faq = renderFilmmakerFaq();
  const countries = faq.match(/<section id="countries">([\s\S]*?)<\/section>/)[1];
  assert.deepEqual([...countries.matchAll(/<li>([^<]+)<\/li>/g)].map(match => match[1]),
    payoutCountryOptions.map(country => country.label));
  for (const text of ['You keep your film rights', 'weekly bank deposits', 'U.S. dollars', 'currency conversion', 'finish verification']) assert.ok(faq.includes(text), text);
});

test('settings link into a single public FAQ for provider setup, rates and payout details', () => {
  const faq = renderFilmmakerFaq(), settings = renderSettingsPage({ csrf: 'test' });
  for (const topic of ['storage', 'payments']) {
    assert.ok(settings.includes(`href="/setup/faq#${topic}"`));
    assert.ok(faq.includes(`<section id="${topic}">`));
  }
  for (const [, anchor] of faq.matchAll(/href="#([^"]+)"/g)) {
    assert.equal(faq.split(`id="${anchor}"`).length, 2, anchor);
  }
  for (const text of ['2.9% + 30¢', '0.5% per transaction', '10 GB-month', '$0.0185 per GB-month', '1 million Class A',
    '10 million Class B', '$4.50', '$0.36', 'weekly bank deposits', 'Cross-border fees']) {
    assert.ok(faq.includes(text), text);
    assert.ok(!settings.includes(text), text);
  }
  assert.doesNotMatch(settings, /About Stripe setup|provider-costs/);
  for (const text of ['Object Read &amp; Write', 'Replace R2 key', 'New sales pause', 'Publish changes', 'Infrequent Access',
    'https://stripe.com/tax/pricing', 'https://developers.cloudflare.com/r2/pricing/']) assert.ok(faq.includes(text), text);
});

test('the public FAQ explains costs and how to sell films', () => {
  const faq = renderFilmmakerFaq();
  assert.equal(faq.match(/<h1>/g)?.length, 1);
  for (const text of ['<h1>FAQ</h1>', '$0.99','$0.33','$0.65','20 GB','$0.19','free storage or request allowances','Sales are final','optional tip','10% of the film price','0% to skip it']) {
    assert.ok(faq.includes(text), text);
  }
  assert.doesNotMatch(faq, /<form\b|<script\b|Stream on GitHub/);
  const questions = [...faq.matchAll(/<h2>(.*?)<\/h2>/g)].map(match => match[1]);
  const start = questions.indexOf('Can I get paid in my country?');
  assert.deepEqual(questions.slice(start, start + 4), ['Can I get paid in my country?', 'How do I put a film on my site?', 'Who owns my film and how do I get paid?', 'What does it cost?']);
  for (const step of ['Copy embed code','Custom HTML','publish your page']) assert.ok(faq.includes(step));
  for (const text of ['Sign up for free', 'filmmaker agreement','permission to distribute','10 GB','180 seconds','starts when they pay','original file',
    'embed code','record their screen','private access link','text subtitles','picture subtitles']) assert.ok(faq.includes(text),text);
});

test('FAQ introduces Stream and distinguishes current storage from future options', () => {
  const faq = renderFilmmakerFaq('live');
  assert.match(faq, /href="#what-is-stream".*id="what-is-stream"><h2>What is Stream\?/s);
  const intro = faq.match(/<section id="what-is-stream">(.*?)<\/section>/s)[1];
  for (const text of ['independent filmmakers', 'Cloudflare R2', 'Stripe', 'platform fee', 'href="#tips"', 'href="#costs"']) {
    assert.ok(intro.includes(text), text);
  }
  assert.match(faq, /id="storage".*only with Cloudflare R2.*plan to add other cloud storage providers.*storage you run yourself/s);
});

test('site guidance shows where to embed the public player and keeps orders private', () => {
  const faq = renderFilmmakerFaq('live', 'worldwide');
  const embed = faq.match(/<section id="embed">([\s\S]*?)<\/section>/)[1];
  assert.match(embed, /Copy embed code.*Copy player link/);
  assert.match(embed, /WordPress.*Custom HTML/);
  assert.doesNotMatch(embed, /WordPress test site|blocked playback|haven’t tested/);
  assert.match(embed, /Here’s where to try it on four website builders:/);
  assert.deepEqual([...embed.matchAll(/<li><strong>(\w+)<\/strong>/g)].map(match => match[1]), ['Wix', 'Squarespace', 'Webflow', 'Framer']);
  assert.match(embed, /Check payment.*Open checkout in a new tab.*same order.*original tab/);
  assert.match(embed, /purchase in a new tab.*private/);
  assert.doesNotMatch(filmmakerHome(), /pay and watch right there|per person/);
  const policy = privacyPage();
  assert.match(policy, /editor.*title, player size and embed code.*after you unpublish/);
  assert.match(policy, /new tab.*offer choices.*doesn’t pass your card details or address/);
});

test('the FAQ helps filmmakers answer playback questions in both workspaces', () => {
  for (const mode of ['live', 'test']) {
    const faq = renderFilmmakerFaq(mode, 'worldwide');
    assert.doesNotMatch(faq, /Can I watch a rental|Can I keep watching|How do I watch again|the email you used to pay/i);
    for (const text of ['my film on a TV', 'my player support picture-in-picture', 'picture-in-picture button on the video', 'Add track',
      'Watch on another device', 'Save purchase link', 'Restore access', 'the email they used at checkout']) {
      assert.ok(faq.includes(text), text);
    }
  }
});

test('the FAQ explains the same viewer total without pilot or testing instructions', () => {
  const modes = [['test', ''], ['live', 'worldwide'], ['live', 'US-NM'], ['live', 'US,CA'], ['live', 'closed']];
  for (const [mode, territory] of modes) {
    const faq = renderFilmmakerFaq(mode, territory);
    // Agreement URLs retain their version names. Only check the words a filmmaker sees.
    assert.doesNotMatch(faq.replace(/<[^>]+>/g, ''), /\bpilot\b|sandbox|test (cards|charge|payments)|live mode/i);
    const tax = faq.match(/<section id="tax">([\s\S]*?)<\/section>/)[1];
    assert.doesNotMatch(tax, /New Mexico|Stripe|address|registration/i);
    assert.match(tax, /rental or purchase price you set/);
    assert.match(tax, /total before they pay/);
    assert.match(tax, /\$5 for a rental.*8%.*40¢.*\$5\.40.*50¢ tip.*\$5\.90/s);
    assert.match(tax, /tax on the tip is already included/i);
  }
});

test('public feature links land on the corresponding FAQ sections and explain access limits', () => {
  const home = filmmakerHome();
  assert.doesNotMatch(home, /Stripe|Cloudflare|market-street-still|allow="payment/i);
  const program = home.match(/<section class="home-program".*?<\/section>/s)[0];
  assert.match(program, /class="program-bill".*href="\/program.svg#short-one".*href="\/program.svg#admission"/s);
  assert.ok(program.includes('<a href="/faq#programs">Three films. One ticket.</a>'));
  assert.ok(program.includes('Build a program of films to sell or rent together.'));
  assert.ok(home.includes('See where people stop watching, what sells and which films they download from a program.'));
  assert.doesNotMatch(program, /Blue Hour|Undertow|Market/i);
  assert.match(home, /you control your files/i);
  const faq = renderFilmmakerFaq('live');
  for (const topic of ['screening-links','vimeo','dashboard-analytics','embed','programs','costs',
    'coupons','watermark','subtitles','tv','storage','storage-pricing','payouts']) {
    assert.ok(home.includes('href="/faq#' + topic + '"'));
  }
  for (const [,id] of home.matchAll(/href="\/faq#([^"]+)"/g)) {
    assert.equal(faq.split('id="' + id + '"').length, 2, id);
  }
  for (const fact of ['without publishing', 'ten invited guests', 'same browser until the link expires', 'separate free allowances'])
    assert.ok(faq.includes(fact), fact);
  assert.match(home, /Vimeo import<small>Coming soon/);
  assert.match(faq, /id="vimeo".*Coming soon.*Add a film/s);
  assert.doesNotMatch(faq, /Connect Vimeo|Select All/);
  assert.doesNotMatch(filmmakerHome(true), /Coming soon/);
  assert.match(renderFilmmakerFaq('test', '', true), /Connect Vimeo.*Select All/s);
  assert.match(faq, /The storage-only estimate leaves out requests/);
  assert.match(faq, /January 1, 2027.*March 15, 2027/);
  assert.match(faq, /2027 rate.*read requests/s);
  assert.match(faq, /watch as soon as Stream confirms payment/);
  assert.match(faq, /A private link lets people watch without paying/);
  assert.match(faq, /We don't use DRM\. We encrypt the viewing copy/);
  assert.match(faq, /some browser extensions may be able to save that copy during a rental\./);
  assert.match(faq, /best way to protect a rental on Stream.*#watermark/);
  assert.match(faq, /Screening watermark.*code beside each address.*everyone gets the same code/);
  assert.match(faq, /Invited emails.*comma, space or Enter.*personal invitation shares progress automatically/s);
  assert.match(faq, /No viewing activity.*only get group reports/s);
  assert.match(faq, /Playback unconfirmed.*pressed Play/);
  const policy = privacyPage();
  assert.match(faq, /Send invitations.*their own link.*password.*any device/);
  assert.match(faq, /Shared links.*Show password/);
  assert.match(policy, /encrypted copy of the shared password.*filmmaker.*expires.*revokes/);
  assert.match(policy, /what can the filmmaker see/i);
  assert.match(policy, /href="\/subprocessors">subprocessor list/);
  assert.match(policy, /operators can see your account email/);
  assert.doesNotMatch(policy, /github\.com|Privacy choices|Known Video/i);
  assert.match(policy, /Resend.*personal link and any password.*forward it to.*your email address/);
  assert.match(faq, /same browser until the link expires.*a copy of the cookie alone won’t work elsewhere/);
  assert.match(policy, /keeps the private key and sends us the public key.*link expires/);
  assert.match(policy, /match that code to your invitation/);
  assert.match(policy, /can't see your individual viewing history/);
  assert.match(policy, /sharing your progress is part of the screening.*date you last watched.*each film/);
  assert.match(policy, /granted access.*Playback unconfirmed/);
  assert.match(policy, /30 days.*across devices.*Viewing privacy.*Delete my progress.*report progress again/);
  assert.match(policy, /just a link or password.*only person with the link/);
  assert.match(faq, /Each link has its own totals.*one start/s);
  assert.doesNotMatch(policy + faq, /opt in|watch either way|Stop sharing and delete progress/);
  for (const fact of ['invited addresses', 'link-specific cookie', 'transfer status', 'Disconnect reporting',
    'After seven days', 'at least ten distinct invited addresses', 'We count days in UTC', 'same browser until the link expires', 'expire after 15 minutes',
    'read-only access', 'We encrypt the reporting credentials', 'We never train AI on your films'])
    assert.ok(policy.includes(fact),fact);
  assert.doesNotMatch(privacyPage({viewer:true}), /rel="canonical"/);
});

test('the sample rental separates sales tax from filmmaker fees and charts the net share', () => {
  const home = filmmakerHome();
  assert.match(home, /Rent your film\. <em>We take 0%/);
  assert.ok(home.includes('How do we make money? <a href="/faq#tips">Tips.</a> That’s it.'));
  assert.match(home, /Platform tips are optional\./);
  // $5 price plus 8% sales tax, standard domestic card, Stripe Tax Basic, no tip.
  for (const line of ['$5.40 at checkout with 8% sales tax', 'U.S. card estimate · No tip',
    'You</dt><dd>$4.51', 'Card processing</dt><dd>$0.46', 'Tax calculation</dt><dd>$0.03',
    'Stream</dt><dd>$0.00', 'pathLength="500" stroke-dasharray="451 49"']) {
    assert.ok(home.includes(line), line);
  }
});

test('FAQ compares payouts with and without a tip and uses the 2027 storage schedule', () => {
  const costs = renderFilmmakerFaq().match(/<section id="costs">([\s\S]*?)<\/section>/)[1];
  assert.match(costs, /<p id="tips">.*The optional tip starts at 10%/);
  assert.doesNotMatch(costs, /2026|December|\$0\.015\b/);
  assert.match(costs, /January 1, 2027.*March 15, 2027/);
  for (const [size, amount] of [[10,'0.00'],[20,'0.19'],[50,'0.74'],[150,'2.59'],[250,'4.44']]) {
    assert.ok(costs.split('<dt>' + size + ' GB</dt>')[1].split('</dd>')[0].endsWith('$' + amount));
  }
  assert.match(costs, /we cover the extra card and tax calculation fees/);
  assert.doesNotMatch(costs, /tip can change your payout/);
  const tables = [...costs.matchAll(/<table aria-label="Estimated breakdown[^>]*>([\s\S]*?)<\/table>/g)];
  const prices = [99, 200, 500, 1000, 2500];
  assert.equal(tables.length, prices.length);
  for (const [index, [,table]] of tables.entries()) {
    const amounts = [...table.matchAll(/<td>\$([\d.]+)<\/td>/g)].map(m => Math.round(Number(m[1]) * 100));
    for (const tip of [0, 1]) {
      const [net, card, calculation, cut, tax, extra, paid] = amounts.filter((_, i) => i % 2 === tip);
      assert.equal(cut, 0);
      assert.equal(net + card + calculation, prices[index]);
      assert.equal(paid, prices[index] + tax + extra);
      assert.equal(extra, Math.round(prices[index] / 10) * tip);
    }
    assert.equal(amounts[0], amounts[1]);
    if (prices[index] === 500) assert.deepEqual(amounts, [451,451,46,46,3,3,0,0,40,40,0,50,540,590]);
  }
});
