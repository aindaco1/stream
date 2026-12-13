import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceEmail, screeningEmail, viewerRecoveryEmail } from '../src/stream-email.js';

test('every Stream email includes one direct link, a readable text alternative and no external assets', () => {
  const link = 'https://stream.example.test/watch#magic-link=' + 'a'.repeat(43);
  const title = 'Brighter <Days> & Nights';
  const invitation = {title, deadline:Date.UTC(2027, 0, 12, 21)};
  const messages = [
    workspaceEmail(link, true), workspaceEmail(link, false), viewerRecoveryEmail(link, title),
    screeningEmail(link), screeningEmail(link, invitation), screeningEmail(link, {...invitation, password:'<secret>&'})
  ];
  for (const {subject, text, html} of messages) {
    assert.ok(text.startsWith(subject));
    assert.equal(text.split(link).length, 2);
    assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]), [link]);
    assert.doesNotMatch(html, /<(?:img|script|form|iframe|svg|link)\b|url\(|@import|\ssrc=/i);
    assert.ok(html.includes('<title>' + subject + '</title>'));
    assert.match(html, /<html lang="en" dir="ltr">/);
    assert.match(html, />Stream<\/td>/);
    assert.match(html, /prefers-color-scheme: dark/);
    assert.equal(html.match(/<h1\b/g)?.length, 1);
    assert.match(html, /<table[^>]*role="presentation"/);
    const action = html.match(/<a [^>]*>([^<]+)<\/a>/)[1];
    assert.ok(text.includes(action + '\n' + link));
  }
  for (const {text, html} of messages.slice(0, -1)) assert.doesNotMatch(text + html, /Password:/);
  const {html, text, subject} = messages.at(-1);
  assert.doesNotMatch(subject, /secret/);
  assert.ok(text.includes('Password: <secret>&'));
  assert.ok(html.includes('&lt;secret&gt;&amp;'));
  assert.ok(html.includes('Brighter &lt;Days&gt; &amp; Nights'));
  assert.doesNotMatch(html, /<secret>|<Days>/);
});
