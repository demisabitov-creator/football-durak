import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import E from '../engine.cjs';
import {LeagueStore} from './league.mjs';
import {handle,response} from './http.mjs';
import {verifyTelegram} from './auth.mjs';
const dir=mkdtempSync(join(tmpdir(),'football-durable-')),file=join(dir,'league.sqlite');
const bot='1234567890',origin='https://demisabitov-creator.github.io';let now=Date.now();
let sql,store;
function start(){
 sql=new DatabaseSync(file);
 const storage={sql:{exec(q,...args){const stmt=sql.prepare(q);const rows=stmt.columns().length?stmt.all(...args):(stmt.run(...args),[]);return {toArray:()=>rows}}},transactionSync(fn){sql.exec('BEGIN IMMEDIATE');try{const result=fn();sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}};
 store=new LeagueStore(storage,()=>now)
}
start();
const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
async function auth(uid,forBot=bot){
 const p=new URLSearchParams({auth_date:String(Math.floor(now/1000)),query_id:'test-'+uid,user:JSON.stringify({id:Number(uid),first_name:'PRIVATE NAME '+uid})});
 const data=forBot+':WebAppData\n'+[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');
 const sig=await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(data));
 p.set('signature',Buffer.from(sig).toString('base64url'));p.set('hash','a'.repeat(64));return p.toString()
}
const endpoint={idFromName:n=>n,get:()=>({fetch:async(url,opts)=>{
 if(new URL(url).pathname==='/health')return response({ok:true,rules:E.RULES,storage:'sqlite'});
 try{const b=JSON.parse(opts.body);return response(store.api(b.uid,new URL(url).pathname,b.body,now))}
 catch(e){return response({error:e.message},e.status||503)}
}})};
const env={TELEGRAM_BOT_ID:bot,LEAGUE:endpoint},verify=(raw,id,t)=>verifyTelegram(raw,id,t,keys.publicKey);
async function request(uid,route,body={},status=200,raw=null,o=origin){
 const r=await handle(new Request('https://league.example'+route,{method:'POST',headers:{Origin:o,'Content-Type':'application/json','X-Telegram-Init':raw||await auth(uid)},body:JSON.stringify(body)}),env,{verify,now});
 const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));if(o===origin)assert.equal(r.headers.get('Access-Control-Allow-Origin'),origin);return j
}
try{
 let r=await handle(new Request('https://league.example/health'),env,{verify,now});assert.equal(r.status,200);assert.equal((await r.json()).rules,7);
 const pre=await handle(new Request('https://league.example/state',{method:'OPTIONS',headers:{Origin:origin}}),env,{verify,now});assert.equal(pre.status,204);
 await request(1,'/state',{},401,await auth(1,'9876543210'));
 await request(1,'/state',{},401,(await auth(1)).replace('PRIVATE','FORGED'));
 await request(1,'/state',{},403,null,'https://evil.example');
 assert.equal(sql.prepare('SELECT count(*) n FROM profiles').get().n,0);
 let a=await request(1,'/state'),b=await request(2,'/state');assert.equal(a.profile.coins,300);assert.equal(a.profile.deck.length,25);assert(!JSON.stringify(a).includes('PRIVATE NAME'));assert(E.validDeck(a.profile.deck,0,a.profile.owned));
 // Legacy profile migration is display-only until the user actually chooses their club.
 const legacy=JSON.parse(sql.prepare('SELECT body FROM profiles WHERE id=?').get('1').body);
 legacy.name='Клуб 457D76875E';delete legacy.clubNamed;delete legacy.logo;
 sql.prepare('UPDATE profiles SET body=? WHERE id=?').run(JSON.stringify(legacy),'1');
 a=await request(1,'/state');assert.equal(a.profile.name,'Новый клуб');assert.equal(a.profile.needsClubName,true);assert.equal(a.profile.logo,'flare');
 await request(1,'/club',{name:'<script>alert(1)</script>',logo:'flare'},400);
 await request(1,'/club',{name:'Красный стадион',logo:'season-solar'},400);
 await request(1,'/club',{name:'A',logo:'flare'},400);
 await request(1,'/club',{name:'x'.repeat(25),logo:'flare'},400);
 a=await request(1,'/club',{name:'  Северные   волки  ',logo:'ice',coins:999999,uid:'2'});
 assert.equal(a.profile.name,'Северные волки');assert.equal(a.profile.logo,'ice');assert.equal(a.profile.needsClubName,false);assert.equal(a.profile.coins,300);assert.equal(a.profile.rating,935);assert.deepEqual(a.profile.deck,legacy.deck);assert.deepEqual(a.profile.owned,legacy.owned);
 b=await request(2,'/club',{name:'Red Lions FC',logo:'royal'});assert.equal(b.profile.name,'Red Lions FC');
 const op=randomUUID();let p=await request(1,'/pack',{kind:'std',request:op});assert.equal(p.items.length,5);const coins=p.profile.coins;
 p=await request(1,'/pack',{kind:'std',request:op});assert.equal(p.profile.coins,coins);
 await request(1,'/pack',{kind:'gold',request:op},400);
 await request(1,'/deck',{cards:Array(25).fill(a.profile.deck[0]),team:0,coach:'tac'},400);
 assert((await request(1,'/queue')).queue);b=await request(2,'/queue');assert(b.game);a=await request(1,'/state');assert.equal(a.game.id,b.game.id);
 assert.equal(a.game.rival,'Red Lions FC');assert.equal(a.game.rivalLogo,'royal');assert.equal(b.game.rival,'Северные волки');assert.equal(b.game.rivalLogo,'ice');await request(1,'/club',{name:'New name',logo:'goal'},400);
 assert(!a.game.rival.includes('PRIVATE'));assert(!Object.hasOwn(a.game,'deck'));assert(!Object.hasOwn(a.game,'players'));
 // Durable restart mid-match, then use both clients to finish a real rules simulation.
 const match=a.game.id;sql.close();start();
 a=await request(1,'/state');b=await request(2,'/state');assert.equal(a.game.id,match);assert.equal(b.game.id,match);
 await request(1,'/action',{match,seq:a.game.seq,action:{kind:'mull',ids:[]}});b=await request(2,'/state');await request(2,'/action',{match,seq:b.game.seq,action:{kind:'mull',ids:[]}});
 for(let n=0;n<100;n++){
  now+=2000;a=await request(1,'/state');b=await request(2,'/state');
  if(a.game.phase==='over')break;
  if(a.game.phase==='end'){now=Math.max(now,a.game.deadline+1);continue}
  const x=a.game.youTurn?a:b,uid=a.game.youTurn?1:2;
  const opts=Object.entries(x.game.legal).flatMap(([id,ls])=>ls.map(move=>({id,...move})));
  const normal=opts.find(o=>!E.byId.get(o.id).special&&E.byId.get(o.id).x!=='agent')||opts[0];
  const move=normal&&x.game.rows[0].atk.length+x.game.rows[0].def.length<5?{kind:'play',...normal}:{kind:'pass'};
  await request(uid,'/action',{match,seq:x.game.seq,action:move});
 }
 a=await request(1,'/state');b=await request(2,'/state');assert.equal(a.game.phase,'over');assert.equal(b.game.phase,'over');assert(a.game.scored);assert(b.game.scored);
 const finalA=a.profile.coins,finalB=b.profile.coins;assert(finalA>coins&&finalB>300);
 const leaders=await request(1,'/leaderboard');assert.equal(leaders.leaders.length,2);assert(leaders.leaders.some(x=>x.name==='Северные волки'&&x.logo==='ice'));assert(leaders.leaders.some(x=>x.name==='Red Lions FC'&&x.logo==='royal'));assert(!JSON.stringify(leaders).includes('PRIVATE'));
 sql.close();start();a=await request(1,'/state');b=await request(2,'/state');assert.equal(a.profile.coins,finalA);assert.equal(b.profile.coins,finalB);assert.equal(a.profile.name,'Северные волки');assert.equal(a.profile.logo,'ice');
 // Queue cancellation and stale expiry.
 await request(3,'/queue');now+=121000;assert.equal((await request(3,'/state')).queue,null);
 assert((await request(3,'/queue')).queue);assert.equal((await request(3,'/cancel')).queue,null);
 // Transaction rollback on invalid action and unauthorized profile mutation.
 const before=sql.prepare('SELECT body FROM profiles WHERE id=?').get('1').body;
 await request(1,'/purchase',{id:'definitely-invalid',request:randomUUID()},400);
 assert.equal(sql.prepare('SELECT body FROM profiles WHERE id=?').get('1').body,before);
 console.log('PASS: Telegram Ed25519 bot binding and forgery rejection, CORS, private identities, server starter deck, idempotent purchases, queue/cancel/expiry, real two-account full match, no leaked hands, durable restart mid-match and after rewards, atomic settlement and rollback.');
}finally{sql.close();rmSync(dir,{recursive:true,force:true})}
