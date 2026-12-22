'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID,createHmac}=require('node:crypto');
const {verifyInit,createService}=require('./server.cjs');
const E=require('./engine.cjs');
const token='test:NOT_A_REAL_BOT_TOKEN',origin='https://game.example',dir=fs.mkdtempSync(path.join(os.tmpdir(),'league-test-')),file=path.join(dir,'state.json');
let now=Date.now();
function auth(id){
 const p=new URLSearchParams({auth_date:String(Math.floor(now/1000)),query_id:'test-'+id,user:JSON.stringify({id,first_name:'PRIVATE NAME '+id})});
 const msg=[...p.entries()].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n');
 p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(msg).digest('hex'));return p.toString();
}
assert.equal(verifyInit(auth(1),token,now).id,'1');
assert(!verifyInit(auth(1),token,now).name.includes('PRIVATE'));
assert.throws(()=>verifyInit(auth(1).replace('PRIVATE','FORGED'),token,now));
assert.throws(()=>verifyInit(auth(1),token,now+90000000));
async function start(){
 const service=createService({token,origin,file,now:()=>now});await new Promise(r=>service.server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+service.server.address().port;
 const call=async(id,p,b={},want=200,raw=null)=>{const r=await fetch(url+p,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Telegram-Init':raw||auth(id)},body:JSON.stringify(b)});const j=await r.json();assert.equal(r.status,want,JSON.stringify(j));return j};
 return {service,call,close:()=>new Promise(r=>service.server.close(r))};
}
(async()=>{
 let svc=await start(),{call,service}=svc;
 await call(9,'/state',{},401,'hash=00');assert(!service.db.profiles['9']);
 let a=await call(1,'/state'),b=await call(2,'/state');
 assert.equal(a.profile.coins,300);assert.equal(a.profile.deck.length,25);
 assert(E.validDeck(a.profile.deck,0,a.profile.owned));assert(!a.profile.name.includes('PRIVATE'));
 const key=randomUUID();
 let pack=await call(1,'/pack',{kind:'std',request:key});assert.equal(pack.items.length,5);const coins=pack.profile.coins;
 let replay=await call(1,'/pack',{kind:'std',request:key});assert.equal(replay.profile.coins,coins);assert.deepEqual(pack.items,replay.items);
 await call(1,'/deck',{team:0,coach:'tac',cards:Array(25).fill(a.profile.deck[0])},400);
 const cheap=E.cards.find(c=>c.r<85&&!pack.profile.owned.includes(c.id));if(cheap&&coins>=80){let k=randomUUID(),p=await call(1,'/purchase',{id:cheap.id,request:k});assert(p.profile.owned.includes(cheap.id));assert.equal(p.profile.coins,coins-80);let q=await call(1,'/purchase',{id:cheap.id,request:k});assert.equal(q.profile.coins,p.profile.coins)}
 assert((await call(1,'/queue')).queue);assert.equal((await call(1,'/cancel')).queue,null);assert((await call(1,'/queue')).queue);
 b=await call(2,'/queue');assert(b.game);a=await call(1,'/state');assert.equal(a.game.id,b.game.id);assert.equal(a.game.hand.length,11);assert(!('deck' in a.game));assert(!('opHand' in a.game));
 let m=service.matches.get(a.game.id);assert.equal(a.game.rival,b.profile.name);
 await call(1,'/action',{match:m.id,seq:a.game.seq,action:{kind:'mull',ids:['unknown']}},400);
 const choose=a.game.hand.slice(0,3);a=await call(1,'/action',{match:m.id,seq:a.game.seq,action:{kind:'mull',ids:choose}});assert(a.game.ready);b=await call(2,'/state');b=await call(2,'/action',{match:m.id,seq:b.game.seq,action:{kind:'mull',ids:[]}});assert.equal(b.game.phase,'play');
 let wrong=1-m.turn;await call(wrong+1,'/action',{match:m.id,seq:m.seq,action:{kind:'pass'}},400);
 let s=m.turn,v=E.view(m,s);await call(s+1,'/action',{match:m.id,seq:m.seq,action:{kind:'play',id:'s001',row:'atk'}},400);
 for(let i=0;i<80&&m.phase!=='over';i++){
  if(m.phase==='end'){now=m.deadline+1;service.tick();continue}
  s=m.turn;v=E.view(m,s);const id=v.hand.find(id=>v.legal[id]?.length);const act=id?{kind:'play',id,...v.legal[id][0]}:{kind:'pass'};
  await call(s+1,'/action',{match:m.id,seq:m.seq,action:act});now+=500;
 }
 assert.equal(m.phase,'over');assert(m.settled);assert(m.scored);
 let score=await call(1,'/state');const before=score.profile.coins;service.tick();assert.equal((await call(1,'/state')).profile.coins,before);
 const ld=await call(1,'/leaderboard');assert.equal(ld.leaders.length,2);assert(ld.leaders.every(x=>!x.name.includes('PRIVATE')&&!('id' in x)));
 await svc.close();svc=await start();assert.equal((await svc.call(1,'/state')).profile.coins,before);assert.equal((await svc.call(1,'/state')).profile.rating,score.profile.rating);await svc.close();
 console.log('PASS: Telegram signature and expiry, anonymous public names, pack/direct idempotency, invalid decks, queue/cancel, hidden rival hand, authenticated turn validation, entire real 2-player match, one-time ranking/rewards, leaderboard and durable profile restart.');
})().catch(err=>{console.error(err);process.exit(1)});
