import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monthlySales, startMonthlySales } from '../src/monthly-sales.js';
import { monthlySalesCsv, monthlySalesPage } from '../src/monthly-sales-view.js';

test('monthly sales joins Stream payments once, includes zero tax and dates refunds independently of sales',async () => {
  const id = 'frr_month', key = 'rk_live_test', month = '2026-11';
  const start = Date.parse('2026-11-01T06:00:00Z')/1000, end = Date.parse('2026-12-01T07:00:00Z')/1000;
  const run = {id,livemode:true,report_type:'tax.itemized_export.1',status:'pending',parameters:{interval_start:start,interval_end:end,timezone:'America/Denver'},result:{id:'file_month'}};
  const order = (name, manual, total, tax, paidAt=start) => ({sessionId:'cs_'+name,intentId:'pi_'+name,chargeId:'ch_'+name,manual,chargedTotalCents:total,taxCents:tax,paidAt});
  const store = {monthlySalesOrders(platform,from,to,charges) {
    assert.deepEqual([platform,from,to],['acct_Stream',start,end]);
    assert.deepEqual(charges,['ch_old','ch_unrelated','ch_oldAuto']);
    return [order('nm',1,110,10),order('us',0,1200,100),order('zero',0,100,0),order('missing',0,500,0),
      order('old',1,500,40,start-1),order('oldAuto',0,500,40,start-5)];
  }};
  const refund = (id,charge,amount,status='succeeded') => ({id:'re_'+id,charge:'ch_'+charge,amount,currency:'usd',status});
  let header, polls=0;
  async function stripe(url,options) {
    const u = new URL(url);
    if (options.method === 'POST') {
      assert.equal(options.body.get('report_type'),run.report_type);
      assert.deepEqual([...options.body.keys()].filter(k => k.includes('taxable') || k.includes('country')),[]);
      header = options.body.getAll('parameters[columns][]').join(',');
      return Response.json({id});
    }
    if (u.pathname.endsWith(id)) return Response.json(run);
    if (u.hostname === 'files.stripe.com') return new Response([header,
      'cs_us,pi_us,transaction,line1,11.00,0.70,usd,US,NM',
      'cs_us,pi_us,transaction,line1,11.00,0.30,usd,US,NM',
      'cs_us,pi_us,transaction,tip,1.00,0,usd,US,NM',
      'cs_zero,pi_zero,transaction,rent,1.00,0,usd,CA,ON',
      're_oldAuto,pi_oldAuto,reversal,rent,-1.00,0,usd,DE,BE',
      'cs_another,pi_unrelated,transaction,sale,42.00,2,usd,GB,'].join('\n'));
    assert.equal(u.pathname,'/v1/refunds');
    assert.equal(u.searchParams.get('created[gte]'),String(start));
    assert.equal(u.searchParams.get('created[lt]'),String(end));
    polls++;
    return u.searchParams.has('starting_after') ?
      Response.json({object:'list',has_more:false,data:[refund('oldAuto','oldAuto',100),refund('failed','us',425,'failed')]}) :
      Response.json({object:'list',has_more:true,data:[refund('manual','old',500),refund('outside','unrelated',123)]});
  }
  assert.equal(await startMonthlySales(key,month,stripe),id);
  const read = () => monthlySales(store,key,'acct_Stream',month,id,stripe);
  assert.equal(await read(),null);
  assert.equal(polls,0);
  run.status='succeeded';
  const rows = await read();
  assert.equal(polls,2);
  assert.match(monthlySalesCsv(rows,month),/2026-11,US,NM,2,0,12.00,1.10,1,5.00,0/);
  assert.match(monthlySalesCsv(rows,month),/2026-11,CA,ON,1,1,1.00,0.00,0,0.00,0/);
  assert.match(monthlySalesCsv(rows,month),/2026-11,DE,BE,0,0,0.00,0.00,1,1.00,0/);
  assert.match(monthlySalesCsv(rows,month),/2026-11,Unknown,,1,1,5.00,0.00,0,0.00,1/);
  assert.match(monthlySalesPage('csrf',month,id,rows),/dashboard.stripe.com\/payments\/pi_missing/);
  run.parameters.taxable=true;
  await assert.rejects(read(),/all-locations/);
  await assert.rejects(startMonthlySales(key,'2099-10',stripe),/completed sales month/);
});
