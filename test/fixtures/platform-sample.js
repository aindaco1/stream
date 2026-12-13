// Synthetic accounts for the disposable dashboard tests. Sales feed the real ledger.
import { sampleSales } from './dashboard-sample.js';

export function platformSample(db, store) {
  const day = Math.floor(Date.now() / 86400000);
  const accounts = [
    ['mesa', 6, [0, 10, 15, 0, 5], ['Open Range', 'High Tide', 'A Western Double Bill']],
    ['saltbox', 11, [0, 5, 0, 0, 10, 0], ['Here and There', 'The Last Light']],
    ['river', 4, [10, 0, 0], ['Ferry at Dawn']],
    ['nightfall', 2, [0, 5, 10, 0], ['Cut to Black']],
    ['daybreak', 1, [5, 0, 0, 0], ['Window Seat']]
  ];
  for (const [owner, volume, tips, titles] of accounts) {
    store.enrollLogin(owner, 'filmmaker', owner + '@example.test');
    const sell = sampleSales(db, owner, tips);
    titles.forEach((title, i) => {
      const program = i === 2;
      const id = (program ? 'p-' : 'f-') + owner + i;
      const item = { id, title, revision:'sample', prices:{ rent:program ? 800 : 500, buy:program ? 1600 : 1000 } };
      if (program) db.prepare('INSERT INTO programs(id,owner,metadata,revision) VALUES(?,?,?,?)').run(id, owner, JSON.stringify(item), item.revision);
      else db.prepare("INSERT INTO films VALUES(?,?,'local',?)").run(id, owner, JSON.stringify(item));
      let orders = 0;
      for (let age = 0; age < 60; age++) {
        const time = (day - age) * 86400;
        const rentals = Math.floor(volume * (1 + Math.cos(age * 1.8 + i)) / (1 + i));
        const purchases = Math.floor((volume * 3 + age) % 9 / (2 + i));
        sell(item, 'rent', rentals, time);
        sell(item, 'buy', purchases, time);
        orders += rentals + purchases;
      }
      const plays = Math.round(orders * (program ? 1.8 : .91));
      db.prepare('INSERT INTO film_counts(filmId,previews,plays,timedPlays,watchSeconds) VALUES(?,?,?,?,?)')
        .run(id, orders * 5, plays, plays, plays * (1100 + 21 * volume));
    });
  }
}
