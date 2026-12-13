import { randomUUID } from 'node:crypto';
import { createScreeningLink } from '../../src/screening-links.js';

// Build watch time and retention from the same group of plays.
export function sampleViewing(starts, duration, rate, seed) {
  const complete = Math.round(starts * rate);
  const bins = {};
  let seconds = 0;
  for (let i = 0; i * 15 < duration; i++) {
    const position = i * 15 / duration;
    const drop = position > .22 + .08 * (seed % 4) ? .3 : 0;
    const loss = Math.min(1, .75 * Math.sqrt(position) + drop);
    bins[i] = starts - Math.round((starts - complete) * loss);
  }
  // Assume viewers who stop in an interval watch half of it. This matters
  // especially for 10–15 second previews, which fit in a single interval.
  for (let i = 0; i * 15 < duration; i++) {
    const end = bins[i + 1] ?? complete;
    seconds += (bins[i] + end) / 2 * Math.min(15, duration - i * 15);
  }
  return { starts, complete, seconds: Math.round(seconds), bins, failed: Number(seed % 19 === 3),
    startup: starts * (260 + seed * 93 % 820), stalls: Math.floor(starts / 16) + Number(seed % 13 === 1) };
}

// A program has one admission even when a viewer starts several films.
export function sampleGroupActivity(index, lineup) {
  const starts = 28 + index * 3;
  const films = lineup.map(() => ({ complete: 0 }));
  const aggregate = { visits: 0, admissions: 0, starts: 0, seconds: 0, films };
  const days = [1, 9, 23].map((age, i) => {
    const count = i === 0 ? starts - 16 : 8;
    const visits = count + 3 + (i ? 0 : index);
    const admissions = count + 1;
    aggregate.visits += visits;
    aggregate.admissions += admissions;
    aggregate.starts += count;
    const reports = lineup.map(({id, duration}, j) => {
      const n = Math.round(count * (1 - j * .12));
      const rate = [.82, .56, .73, .45][(index + j) % 4];
      const report = sampleViewing(n, duration, rate, index + age + j);
      films[j].complete += report.complete;
      aggregate.seconds += report.seconds;
      return { id, report };
    });
    return { age, visits, admissions, reports };
  });
  return { aggregate, days };
}

// Playable sample links. The preview uses the same rows for the link and
// audience tabs without consuming admissions or writing synthetic activity.
export async function sampleGroupScreenings(store, owner, titles, enabled = () => true) {
  const label = 'Community screening · Sample data';
  const groups = new Map();
  const activity = new Map();
  const links = store.screeningLinks.bind(store);
  for (const [i, title] of titles.entries()) {
    const existing = links(owner, title.id).find(link => link.label === label);
    const id = existing?.id ?? await createScreeningLink(store, owner, title, {
      label, days: 30, password: 'popcorn'
    });
    const link = existing ?? links(owner, title.id).find(row => row.id === id);
    if (link.restricted || !link.hasPassword) continue;
    if (link.state === 'revoked' || link.deadline <= Date.now()) {
      groups.set(id, null);
      continue;
    }
    const lineup = title.members
      ? store.screeningProgramVersion(owner, title.id, link.revision).lineup.filter(item => item.role === 'film')
      : [title];
    const sample = sampleGroupActivity(i, lineup.map(({id, revision}) => ({
      id, duration: store.screenerVersion(owner, id, revision).duration
    })));
    groups.set(id, sample.aggregate);
    activity.set(title.id, sample.days);
  }
  store.screeningLinks = (maker, title) => {
    const rows = links(maker, title);
    if (maker !== owner) return rows;
    if (!enabled()) return rows.filter(row => !groups.has(row.id));
    for (const row of rows) {
      const sample = groups.get(row.id);
      if (!sample) continue;
      // Keep the real counters live when someone tries the sample link.
      for (const key of ['visits','admissions','starts','seconds']) row.aggregate[key] += sample[key];
      row.aggregate.films.forEach((film, i) => { film.complete += sample.films[i].complete; });
    }
    return rows;
  };
  return activity;
}

// For disposable local libraries only. No mail or media requests.
export async function sampleScreening(store, owner, title, { label = 'Festival jury · Sample data', seed = 0, days = 30 } = {}) {
  const emails = ['alex@example.test', 'jo@example.test', 'sam@example.test'];
  const id = await createScreeningLink(store, owner, title, {
    label, days, emails: emails.join(' '), limit: 4, scope: 'person', watermark: 'on'
  });
  const link = store.screeningLinks(owner, title.id).find(link => link.id === id);
  const lineup = title.members ? store.screeningProgramVersion(owner, title.id, link.revision).lineup : [title];
  for (const [index, rates] of [[0, [42]], [0, [98, 92, 45, 100]], [1, [67, 32, 96, 0]]]) {
    const device = randomUUID();
    const code = store.screeningChallenge(id, device, emails[index]);
    store.verifyScreeningDevice(id, device, code);
    store.admitScreening(id, device);
    const { session, verifiedRecipient } = store.screeningAccess(id, device);
    for (const [i, member] of lineup.entries()) {
      const rate = rates[(i + seed) % rates.length];
      if (!rate) continue;
      const duration = Math.ceil(store.film(owner, member.id).duration);
      const covered = Math.round(duration * rate / 100);
      const report = {seq: 1, duration, covered, seconds: covered, bins: [], stalls: 0, startup: 250, failed: false};
      const key = title.members ? title.id + '/' + member.id : title.id;
      store.recordAudience(owner, key, link.revision, 'screener', session, JSON.stringify(report), verifiedRecipient,
        {link: id, device, film: member.id, revision: member.revision});
    }
    store.finishScreening(id, device, session);
  }
  return store.screeningLinks(owner, title.id).find(link => link.id === id);
}
