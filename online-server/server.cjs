'use strict';
const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const {createHmac,timingSafeEqual,randomInt}=require('node:crypto');
const E=require('./engine.cjs');
const {cards,COACHES,RULES,starter,validDeck,makeMatch,action,advance,view}=E;
const POOL=cards.concat(COACHES.map(k=>({id:'coach-'+k,r:88,coach:k})));
const prices=[80,150,280,650],dupes=[5,10,20,45], rarity=c=>c.r>=90?3:c.r>=88?2:c.r>=85?1:0;
const PACKS={std:{cost:100,w:[55,28,14,3],min:0},gold:{cost:250,w:[20,35,35,10],min:2}};
function verifyInit(raw,token,now=Date.now()){
 if(typeof raw!=='string'||raw.length>10000||!token)throw Error('Откройте игру через Telegram');
 const p=new URLSearchParams(raw),pairs=[...p.entries()],keys=pairs.map(([k])=>k);
 if(new Set(keys).size!==keys.length)throw Error('Неверные данные Telegram');
 const hash=p.get('hash');if(!hash||!/^[a-f0-9]{64}$/i.test(hash))throw Error('Неверные данные Telegram');
 const msg=pairs.filter(([k])=>k!=='hash').sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 const secret=createHmac('sha256','WebAppData').update(token).digest();
 const expected=createHmac('sha256',secret).update(msg).digest();
 if(!timingSafeEqual(expected,Buffer.from(hash,'hex')))throw Error('Неверная подпись Telegram');
 const date=Number(p.get('auth_date'));if(!Number.isSafeInteger(date)||now/1000-date>86400||date-now/1000>60)throw Error('Сессия истекла. Переоткройте игру в Telegram.');
 let u;try{u=JSON.parse(p.get('user'))}catch{throw Error('Неверный профиль Telegram')}
 if(!Number.isSafeInteger(u?.id)||u.id<=0)throw Error('Неверный профиль Telegram');
 const name='Клуб '+createHmac('sha256',token).update('public-club:'+String(u.id)).digest('hex').slice(0,8).toUpperCase();
 return {id:String(u.id),name};
}
const seasonKey=now=>new Date(now).toISOString().slice(0,7);
const dayKey=now=>new Date(now).toISOString().slice(0,10);
function createService(opts){
 const {token,origin,file}=opts;const now=opts.now||Date.now;
 if(!token||!origin||!file)throw Error('Set BOT_TOKEN, GAME_ORIGIN and DATA_FILE');
 fs.mkdirSync(path.dirname(file),{recursive:true});
 let db={profiles:{},pairs:{}};
 if(fs.existsSync(file)){db=JSON.parse(fs.readFileSync(file,'utf8'));if(!db.profiles||!db.pairs)throw Error('Invalid database')}
 let spending=false;const persist=()=>{if(spending)return;const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db),{mode:0o600});fs.renameSync(tmp,file)};
 const queues=new Map(),matches=new Map(),active=new Map(),limits=new Map();
 function rec(p,key=seasonKey(now())){
  if(!p.seasons[key])p.seasons[key]={rating:935,wins:0,losses:0,draws:0};
  return p.seasons[key];
 }
 function profile(u){
  let p=db.profiles[u.id],dirty=false;
  if(!p){let owned=starter();p={id:u.id,name:u.name,coins:300,owned,coaches:['tac'],team:0,coach:'tac',deck:owned.filter((id,i)=>E.byId.get(id).x!=='agent'||owned.slice(0,i).every(x=>E.byId.get(x).x!=='agent')).slice(0,25),seasons:{}};db.profiles[u.id]=p;dirty=true}
  if(p.name!==u.name){p.name=u.name;dirty=true}
  if(!p.seasons[seasonKey(now())]){rec(p);dirty=true}
  if(dirty)persist();return p
 }
 function pub(p){return {name:p.name,coins:p.coins,owned:p.owned,coaches:p.coaches,team:p.team,coach:p.coach,deck:p.deck,season:seasonKey(now()),...rec(p)}}
 function matchFor(p){return matches.get(active.get(p.id))}
 function pairMatch(){
  const t=now();
  for(const [id,q] of queues)if(t-q.seen>40000||t-q.at>120000)queues.delete(id);
  const qs=[...queues].sort((a,b)=>a[1].at-b[1].at);
  for(const [id,q] of qs){
   if(!queues.has(id))continue;
   const p=db.profiles[id],rating=rec(p).rating,tol=Math.min(600,75+Math.floor((t-q.at)/10000)*75);
   const rival=qs.find(([rid,rq])=>rid!==id&&queues.has(rid)&&Math.abs(rec(db.profiles[rid]).rating-rating)<=Math.min(tol,Math.min(600,75+Math.floor((t-rq.at)/10000)*75)));
   if(!rival)continue;
   const [rid]=rival,m=makeMatch([p,db.profiles[rid]],t);m.season=seasonKey(t);m.day=dayKey(t);matches.set(m.id,m);active.set(id,m.id);active.set(rid,m.id);queues.delete(id);queues.delete(rid);
  }
 }
 function settle(m){
  if(m.phase!=='over'||m.settled)return;
  m.settled=true;m.ended=now();
  const ps=m.players.map(x=>db.profiles[x]),rs=ps.map(p=>rec(p,m.season)),pairKey=m.day+':'+m.players.slice().sort().join(':');
  const winner=m.forfeit!==null?(1-m.forfeit):m.wins[0]>m.wins[1]?0:m.wins[1]>m.wins[0]?1:null;
  // At least three genuinely played cards by EACH side; passes/coach actions cannot farm rewards.
  const scored=m.plays.every(n=>n>=3)&&(db.pairs[pairKey]||0)<3;
  const rating0=rs.map(r=>r.rating);
  if(scored){
   db.pairs[pairKey]=(db.pairs[pairKey]||0)+1;
   const expect=1/(1+Math.pow(10,(rs[1].rating-rs[0].rating)/400)),score=winner===null?.5:winner===0?1:0,delta=Math.round(24*(score-expect));
   rs[0].rating=Math.max(0,rs[0].rating+delta);rs[1].rating=Math.max(0,rs[1].rating-delta);
   for(let i=0;i<2;i++){if(winner===null)rs[i].draws++;else if(winner===i)rs[i].wins++;else rs[i].losses++;ps[i].coins+=winner===null?25:winner===i?60:15}
  }else if(m.forfeit!==null){const r=rs[m.forfeit];r.rating=Math.max(0,r.rating-12);r.losses++}
  m.ratingDelta=rs.map((r,i)=>r.rating-rating0[i]);m.scored=scored;persist();
 }
 function tick(){
  for(const m of matches.values()){advance(m,now());settle(m);if(m.ended&&now()-m.ended>3600000){matches.delete(m.id);for(const id of m.players)if(active.get(id)===m.id)active.delete(id)}}
  pairMatch();
 }
 function state(p){
  tick();const m=matchFor(p),q=queues.get(p.id);
  if(q)q.seen=now();
  let game=null;
  if(m){let s=m.players.indexOf(p.id);game={...view(m,s),rival:db.profiles[m.players[1-s]].name,ratingDelta:m.ratingDelta?.[s],scored:m.scored}}
  return {rules:RULES,profile:pub(p),queue:q?{seconds:Math.floor((now()-q.at)/1000)}:null,game,now:now()};
 }
 function inactive(p){if(queues.has(p.id)||matchFor(p)?.phase&&matchFor(p).phase!=='over')throw Error('Закончите поиск или матч')}
 function owned(p,c){return c.coach?p.coaches.includes(c.coach):p.owned.includes(c.id)}
 function grant(p,c){if(c.coach)p.coaches.push(c.coach);else p.owned.push(c.id)}
 function pack(p,k){
  inactive(p);const b=PACKS[k];if(!b||p.coins<b.cost)throw Error('Недостаточно монет');
  p.coins-=b.cost;const tiers=Array.from({length:5},()=>{let n=randomInt(100);for(let i=0;i<4;i++){if(n<b.w[i])return i;n-=b.w[i]}return 3});
  if(b.min&&!tiers.some(r=>r>=b.min))tiers[0]=randomInt(5)===0?3:2;
  const items=tiers.map(r=>{let pool=POOL.filter(c=>rarity(c)===r),c=pool[randomInt(pool.length)],dup=owned(p,c);if(dup)p.coins+=dupes[r];else grant(p,c);return{id:c.id,dup,coins:dup?dupes[r]:0}});
  persist();return items;
 }
 function onceSpend(p,b,fn){
  if(typeof b.request!=='string'||!/^([a-f0-9-]{36})$/i.test(b.request))throw Error('Неверный код операции');
  const receipts=p.receipts||[];const old=receipts.find(x=>x.key===b.request);
  if(old)return {...state(p),...(old.items?{items:old.items}:{})};
  const snapshot=JSON.parse(JSON.stringify(p));
  spending=true;try{
   const r=fn();p.receipts=[...receipts.slice(-63),{key:b.request,items:r.items}];spending=false;persist();return r;
  }catch(e){
   spending=false;
   // Restore the entire pre-transaction profile, including absence of a first
   // receipt. Otherwise a failed write leaves a phantom successful receipt.
   for(const k of Object.keys(p))if(!Object.hasOwn(snapshot,k))delete p[k];
   Object.assign(p,snapshot);throw e
  }
 }
 function api(p,route,b){
  tick();
  switch(route){
   case '/state':return state(p);
   case '/queue':{
    if(matchFor(p)&&matchFor(p).phase!=='over')return state(p);
    if(!validDeck(p.deck,p.team,p.owned)||!p.coaches.includes(p.coach))throw Error('Соберите допустимую колоду из 25 карт');
    if(queues.has(p.id))return state(p);active.delete(p.id);queues.set(p.id,{at:now(),seen:now()});return state(p);
   }
   case '/cancel':queues.delete(p.id);return state(p);
   case '/action':{
    let m=matchFor(p);if(!m||m.id!==b.match||b.seq!==m.seq)throw Error('Состояние матча изменилось. Повторите действие.');
    action(m,m.players.indexOf(p.id),b.action,now());settle(m);return state(p);
   }
   case '/deck':{
    inactive(p);if(!validDeck(b.cards,b.team,p.owned)||!p.coaches.includes(b.coach))throw Error('Недопустимая колода');
    p.deck=b.cards.slice();p.team=b.team;p.coach=b.coach;persist();return state(p);
   }
   case '/pack':return onceSpend(p,b,()=>({...state(p),items:pack(p,b.kind),profile:pub(p)}));
   case '/purchase':return onceSpend(p,b,()=>{
    inactive(p);let c=POOL.find(c=>c.id===b.id);if(!c||owned(p,c))throw Error('Карта уже есть или недоступна');
    let price=prices[rarity(c)];if(p.coins<price)throw Error('Недостаточно монет');
    p.coins-=price;grant(p,c);persist();return state(p);
   });
   case '/leaderboard':{
    const k=seasonKey(now());return {season:k,leaders:Object.values(db.profiles).filter(p=>p.seasons[k]&&p.seasons[k].wins+p.seasons[k].losses+p.seasons[k].draws>0).sort((a,b)=>b.seasons[k].rating-a.seasons[k].rating||b.seasons[k].wins-a.seasons[k].wins).slice(0,100).map(p=>({name:p.name,...p.seasons[k]}))};
   }
   default:throw Error('Неизвестный запрос');
  }
 }
 const server=http.createServer(async(req,res)=>{
  const cors=req.headers.origin===origin;
  if(cors){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Content-Type, X-Telegram-Init');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS')}
  const send=(status,body)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(body))};
  if(req.method==='OPTIONS')return send(cors?204:403,{});
  if(req.url==='/health'&&req.method==='GET')return send(200,{ok:true,rules:RULES});
  if(req.method!=='POST'||!cors)return send(403,{error:'Доступ запрещён'});
  let u;try{u=verifyInit(req.headers['x-telegram-init'],token,now())}catch(e){return send(401,{error:e.message})}
  const bucket=limits.get(u.id)||{at:now(),n:0};if(now()-bucket.at>10000){bucket.at=now();bucket.n=0}bucket.n++;limits.set(u.id,bucket);if(bucket.n>40)return send(429,{error:'Слишком много запросов'});
  try{
   let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>16000){send(413,{error:'Слишком большой запрос'});return}}
   const b=JSON.parse(raw||'{}');if(!b||typeof b!=='object'||Array.isArray(b))throw Error('Неверный запрос');
   send(200,api(profile(u),req.url,b))
  }catch(e){send(400,{error:e.message||'Ошибка сервера'})}
 });
 const timer=setInterval(()=>{try{tick()}catch(e){console.error('Online tick failed:',e.message)}},1000);timer.unref();server.on('close',()=>clearInterval(timer));
 return {server,db,tick,queues,matches,active};
}
if(require.main===module){
 const port=Number(process.env.PORT||8080),service=createService({token:process.env.BOT_TOKEN,origin:process.env.GAME_ORIGIN,file:process.env.DATA_FILE||'./data/league.json'});
 service.server.listen(port,'0.0.0.0',()=>console.log('League service running on '+port));
}
module.exports={verifyInit,createService,seasonKey};
