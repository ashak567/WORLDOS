import {test} from 'node:test';
import assert from 'node:assert/strict';
import data from '../src/components/airports.json' with {type:'json'};
import {catalogue,matchAirport,nearby,options,corridor,ground} from '../src/components/flightNetwork.ts';
const all=catalogue(data.rows);
const hub=q=>matchAirport(all,q);
const a=hub('Bangalore'), b=hub('Fukuoka');
test('Bengaluru to Fukuoka via Changi and Hong Kong even during board outage',()=>{
  assert.equal(a,hub('VOBL'));assert.equal(a,hub('Bengaluru'));
  assert.equal(b.iata,'FUK');
  const plans=options(all,a,b,new Set(),new Set());
  assert.deepEqual(plans.map(p=>p.map(h=>h.iata)),[['BLR','SIN','FUK'],['BLR','HKG','FUK']]);
  const plan=corridor(plans[0]);
  assert.equal(plan.is_direct,false);
  assert.equal(plan.transfer.name,'Singapore Changi Airport');
  assert.deepEqual(plan.waypoints_3d[32],[hub('SIN').longitude,hub('SIN').latitude,100]);
  assert.ok(plan.waypoints_3d.flat().every(Number.isFinite));
});
test('no invented routes and only shared connection airports',()=>{
  const d=hub('LHR'),f=hub('HND');
  assert.deepEqual(options(all,d,f,new Set(),new Set()),[]);
  const paths=options(all,d,f,new Set(['HND','DXB','DEL']),new Set(['DXB','HKG']));
  assert.deepEqual(paths.map(p=>p.map(h=>h.iata)),[['LHR','HND'],['LHR','DXB','HND']]);
  assert.equal(options(all,undefined,f,new Set(),new Set(['DEL'])).length,1);
});
test('nearby airports for a ground transfer from Ooty',()=>{
  const list=nearby(all,{latitude:11.41,longitude:76.69});
  assert.equal(list[0].a.iata,'CJB');
  assert.ok(list[0].d<list[1].d);
});
test('ground presence needs a recent board and a fresh non-estimated aircraft',()=>{
  const report={time:1000,on_ground:[{last_heard:970,aircraft:'A320'},{last_heard:990,aircraft:'TWR'},{last_heard:999,position_estimated:true},{last_heard:694},{last_heard:1500}]};
  assert.equal(ground(report,1000).length,1);assert.deepEqual(ground(report,1450),[]);
});