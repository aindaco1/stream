import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { exampleHeaders, examplePlayer, renderPlayer } from '../src/player-page.js';

const template = await readFile(new URL('../public/player.html', import.meta.url), 'utf8');

test('the public demo is self-contained and cannot submit payments', () => {
  const page = examplePlayer(template);
  assert.match(page, /data-checkout="false"/);
  assert.match(page, /No card needed/);
  assert.match(page, /id="demo-confirm"/);
  assert.doesNotMatch(page, /Payments by|test card|https?:\/\/[^"]*stripe/i);
  assert.match(exampleHeaders['Content-Security-Policy'], /default-src 'none'; script-src 'self';/);
  assert.match(exampleHeaders['Content-Security-Policy'], /form-action 'none'/);
  assert.doesNotMatch(exampleHeaders['Content-Security-Policy'], /stripe|connect-src|https?:/);
});

test('the demo confirmation never appears on paid films', () => {
  const page = renderPlayer(template, {
    published: { title: 'Feature', prices: { rent: 500 } }, fields: [], style: 'broadside', mode: 'live', payable: true
  });
  assert.match(page, /Payments by Stripe/);
  assert.match(page, /src="\/app.js"/);
  assert.doesNotMatch(page, /demo-confirm|No card needed|example-download|play-excerpt/);
});
