import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.js';
import { price, getPromo, lineUnit, lineKey } from '../shared/pricing.js';

let project, app, base, menu, dataFile;
async function start(){
  app=await createApp({dataFile});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+app.address().port;
}
async function stop(){if(app?.listening)await new Promise((resolve,reject)=>app.close(error=>error?reject(error):resolve()));}
before(async()=>{
  project=await mkdtemp(join(tmpdir(),'grand-hotel-test-'));dataFile=join(project,'orders.json');
  await start();menu=(await request('/api/menu')).data;
});
after(async()=>{await stop();await rm(project,{recursive:true,force:true});});
async function request(path,data,method=data===undefined?'GET':'POST',headers={}){
  const response=await fetch(base+path,{method,headers:{...(data===undefined?{}:{'content-type':'application/json'}),...headers},body:data===undefined?undefined:JSON.stringify(data)});
  return {status:response.status,data:await response.json()};
}
const line=(overrides={})=>({itemId:'burger',optionId:'o1',extraIds:[],quantity:2,notes:'',...overrides});
const payload=(room=204,overrides={})=>({
  roomNumber:room,lines:[line()],promoCode:'VIP15',tip:{type:'percent',value:5},
  guest:{fullName:'Test Guest'},delivery:{type:'asap',slot:null},paymentMethod:'room',ecoCutlery:true,deliveryInstructions:'Knock quietly',...overrides
});
const roompath=(room,id='',action='')=>'/api/rooms/'+room+'/orders'+(id?'/'+id:'')+(action?'/'+action:'');
async function order(room=204,overrides={}){
  const r=await request(roompath(room),payload(room,overrides));assert.equal(r.status,201,JSON.stringify(r.data));return r.data.order;
}
test('menu contains 16 items, 4 categories, required options and sold-out item',()=>{
  assert.equal(menu.items.length,16);assert.equal(menu.categories.length,4);
  assert.ok(menu.items.every(i=>i.options.length>=2&&i.extras.length>=1&&Number.isInteger(i.price)));
  assert.equal(menu.items.find(i=>i.id==='gelato').available,false);
});
test('cent-based formulas, variant identity and free delivery',()=>{
  const item=menu.items.find(i=>i.id==='burger');
  assert.equal(lineUnit(item,line({optionId:'o2',extraIds:['e1']})),3000);
  assert.equal(lineKey(line({extraIds:['e1','e2'],notes:' hi '})),lineKey(line({extraIds:['e2','e1'],notes:'hi'})));
  assert.notEqual(lineKey(line()),lineKey(line({notes:'no salt'})));
  const p=price([{unitPrice:2250,quantity:2}],'VIP15',{type:'percent',value:5});
  assert.deepEqual([p.subtotal,p.discount,p.deliveryFee,p.vat,p.tip,p.total],[4500,675,500,497,191,5013]);
  const free=price([{unitPrice:5000,quantity:1}]);assert.equal(free.deliveryFee,0);
  assert.equal(price([{unitPrice:100,quantity:1}],'FREEDEL').deliveryFee,0);
  assert.equal(getPromo('SUITE10',3999).valid,false);assert.equal(getPromo('SUITE10',4000).discount,1000);
});
test('server ignores forged pricing; uses authoritative item, option, extra, tax and tip',async()=>{
  const o=await order(204,{lines:[{...line({optionId:'o2',extraIds:['e1']}),unitPrice:1,lineTotal:2}],totals:{total:1},subtotal:1});
  assert.equal(o.lines[0].unitPrice,3000);assert.equal(o.totals.subtotal,6000);
  assert.equal(o.totals.discount,900);assert.equal(o.totals.deliveryFee,0);
  assert.equal(o.totals.vat,663);assert.equal(o.totals.tip,255);assert.equal(o.totals.total,6018);
  assert.equal(o.status,'Order Received');assert.ok(o.timeline[0].at);
});
test('rejects invalid carts, options, extras, missing names, invalid room and promo',async()=>{
  const cases=[
    [{lines:[]},422], [{lines:[line({quantity:-1})]},422], [{lines:[line({quantity:1.5})]},422],
    [{lines:[line({itemId:'unknown'})]},404], [{lines:[line({itemId:'gelato'})]},409],
    [{lines:[line({optionId:'bad'})]},422],[{lines:[line({extraIds:['e1','e1']})]},422],
    [{lines:[line({extraIds:['bad']})]},422], [{guest:{fullName:' '}},422],
    [{roomNumber:305},403],[{roomNumber:100},422],
    [{promoCode:'SUITE10',lines:[line({quantity:1})]},422],
    [{promoCode:'NOPE'},422], [{tip:{type:'custom',value:-1}},422],
    [{tip:{type:'percent',value:7}},422], [{tip:{type:'custom',value:1.5}},422],
    [{delivery:{type:'scheduled',slot:'invalid'}},422], [{ecoCutlery:'true'},422],
    [{paymentMethod:'crypto'},422]
  ];
  for(const [overrides,status] of cases){
    const r=await request(roompath(204),payload(204,overrides));
    assert.equal(r.status,status,JSON.stringify(overrides));assert.ok(r.data.error.code);assert.ok(r.data.error.message);
  }
  assert.equal((await request(roompath(100))).status,422);
  const malformed=await fetch(base+roompath(204),{method:'POST',headers:{'content-type':'application/json'},body:'{bad'});
  assert.equal(malformed.status,400);assert.equal((await malformed.json()).error.code,'INVALID_JSON');
  assert.equal((await request('/api/missing')).status,404);
});
test('quote and scheduled checkout with valid slots',async()=>{
  const kitchen=(await request('/api/kitchen')).data;
  assert.ok(kitchen.open);assert.ok(kitchen.slots.length>0);
  const quote=await request('/api/quote',{lines:[line()],promoCode:'SUITE10',tip:{type:'custom',value:123}});
  assert.equal(quote.status,200);assert.equal(quote.data.totals.discount,1000);assert.equal(quote.data.totals.tip,123);
  const o=await order(305,{delivery:{type:'scheduled',slot:kitchen.slots[0]}});
  assert.equal(o.delivery.type,'scheduled');assert.equal(o.delivery.slot,kitchen.slots[0]);
});
test('exact variants merge, distinct notes remain distinct',async()=>{
  const o=await order(305,{lines:[line({quantity:1,extraIds:['e1','e2'],notes:' hello '}),line({quantity:2,extraIds:['e2','e1'],notes:'hello'}),line({quantity:1,notes:'different'})]});
  assert.equal(o.lines.length,2);assert.equal(o.lines[0].quantity,3);assert.equal(o.lines[1].quantity,1);
});
test('room isolation for list, get, cancel and advance',async()=>{
  const a=await order(204),b=await order(305);
  for(const [room,own,other] of [[204,a,b],[305,b,a]]){
    const result=(await request(roompath(room))).data;
    assert.ok(result.orders.some(o=>o.id===own.id));assert.ok(result.orders.every(o=>o.roomNumber===room));
    assert.ok(!result.orders.some(o=>o.id===other.id));assert.equal((await request(roompath(room,other.id))).status,404);
    assert.equal((await request(roompath(room,other.id,'cancel'),{})).status,404);
    assert.equal((await request(roompath(room,other.id,'advance'),{})).status,404);
  }
});
test('cancel received, reject cancellation after preparation, deliver all stages',async()=>{
  const received=await order();
  const cancelled=await request(roompath(204,received.id,'cancel'),{});
  assert.equal(cancelled.status,200);assert.equal(cancelled.data.order.status,'Cancelled');assert.ok(cancelled.data.order.cancelledAt);
  assert.equal((await request(roompath(204,received.id,'advance'),{})).status,409);
  const fresh=await order();
  let current=(await request(roompath(204,fresh.id,'advance'),{})).data.order;
  assert.equal(current.status,'Kitchen Preparing');
  assert.equal((await request(roompath(204,fresh.id,'cancel'),{})).status,409);
  current=(await request(roompath(204,fresh.id,'advance'),{})).data.order;assert.equal(current.status,'On the Way');
  current=(await request(roompath(204,fresh.id,'advance'),{})).data.order;assert.equal(current.status,'Delivered');
  assert.equal(current.timeline.length,4);
  assert.equal((await request(roompath(204,fresh.id,'advance'),{})).status,409);
});
test('atomic serialized parallel writes, restart persistence and active badge',async()=>{
  const created=await Promise.all(Array.from({length:15},(_,i)=>order(i%2?204:305,{guest:{fullName:'Concurrent Guest '+i}})));
  const ids=new Set(created.map(o=>o.id));assert.equal(ids.size,15);
  const disk=JSON.parse(await readFile(dataFile,'utf8'));
  assert.ok(created.every(o=>disk.orders.some(saved=>saved.id===o.id)));
  assert.deepEqual((await readdir(project)).sort(),['orders.json']);
  const before=(await request(roompath(204))).data;
  await stop();await start();
  const after=(await request(roompath(204))).data;
  assert.deepEqual(before,after);
  assert.equal(after.activeCount,after.orders.filter(o=>!['Delivered','Cancelled'].includes(o.status)).length);
});
test('competing cancellation and advance commits only one compatible transition',async()=>{
  const o=await order();
  const results=await Promise.all([request(roompath(204,o.id,'cancel'),{}),request(roompath(204,o.id,'advance'),{})]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
});
test('cross-origin mutations rejected, static file traversal not exposed',async()=>{
  const r=await request(roompath(204),payload(), 'POST',{origin:'https://other.invalid'});
  assert.equal(r.status,403);
  const response=await fetch(base+'/data/orders.json');
  assert.equal(response.status,404);
  const home=await fetch(base+'/');assert.equal(home.status,200);
  assert.ok(home.headers.get('content-security-policy').includes("script-src 'self'"));
});
test('static frontend shell, shared module, stylesheet and bundled assets are accessible',async()=>{
  for(const name of ['/','/app.js','/styles.css','/shared/pricing.js','/menu-art.png','/favicon.svg','/fonts/serif.ttf','/fonts/sans.ttf','/fonts/sans-bold.ttf']){
    const response=await fetch(base+name);assert.equal(response.status,200,name);
    assert.ok((await response.arrayBuffer()).byteLength>0,name);
    if(name==='/app.js')assert.match(response.headers.get('content-type'),/javascript/);
  }
  const shell=await (await fetch(base+'/')).text();
  assert.match(shell,/<title>ChatGPT Grand Hotel — In-Room Dining<\/title>/);
  assert.match(shell,/<script type="module" src="\/app.js"><\/script>/);
});
