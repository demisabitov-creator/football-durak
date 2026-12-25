import E from '../engine.cjs';
import {randomInt} from 'node:crypto';
const {cards,COACHES,RULES,starter,validDeck,makeMatch,action,advance,view}=E;
const POOL=cards.concat(COACHES.map(k=>({id:'coach-'+k,r:88,coach:k})));
const prices=[80,150,280,650],dupes=[5,10,20,45],rarity=c=>c.r>=90?3:c.r>=88?2:c.r>=85?1:0;
const PACKS={std:{cost:100,w:[55,28,14,3],min:0},gold:{cost:250,w:[20,35,35,10],min:2}};
const seasonKey=now=>new Date(now).toISOString().slice(0,7),dayKey=now=>new Date(now).toISOString().slice(0,10);
export class LeagueError extends Error{constructor(message,status=400){super(message);this.status=status}}
const fail=(m,s)=>{throw new LeagueError(m,s)};
export const routes=new Set(['/state','/queue','/cancel','/action','/deck','/pack','/purchase','/leaderboard','/club']);
// The twelve base cosmetic crests are available to all online players.
const CRESTS=new Set(['flare','royal','thunder','emerald','orbit','eagle','goal','comet','laurel','fortress','ice','striker']);
const crestOf=p=>CRESTS.has(p.logo)?p.logo:'flare';
const unnamed=p=>!p.clubNamed&&(typeof p.name!=='string'||/^Клуб [0-9A-F]{10}$/.test(p.name)||p.name==='Новый клуб');
const clubName=p=>unnamed(p)?'Новый клуб':p.name;
function normalizeName(raw){
 if(typeof raw!=='string'||raw.length>100)fail('Введите название клуба');
 const name=raw.normalize('NFKC').trim().replace(/ +/g,' ');
 if(!/^[\p{L}\p{N}][\p{L}\p{N} .-]{1,22}[\p{L}\p{N}]$/u.test(name)||[...name].length>24)fail('Название: от 3 до 24 символов, буквы, цифры, пробел, точка или дефис');
 if(/^Клуб [0-9A-F]{10}$/i.test(name)||name.toLowerCase()==='новый клуб')fail('Придумайте своё название клуба');
 return name
}
const validId=id=>typeof id==='string'&&/^[1-9][0-9]{0,15}$/.test(id);
const tolerance=(t,at)=>Math.min(600,75+Math.floor(Math.max(0,t-at)/10000)*75);
export class LeagueStore{
 constructor(storage,clock=Date.now){
  this.storage=storage;this.sql=storage.sql;this.clock=clock;this.lastCleanup=0;this.limits=new Map();
  storage.transactionSync(()=>{
   this.sql.exec('CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, body TEXT NOT NULL, season TEXT NOT NULL, rating INTEGER NOT NULL, games INTEGER NOT NULL)');
   this.sql.exec('CREATE INDEX IF NOT EXISTS profile_rank ON profiles(season,rating DESC,games)');
   this.sql.exec('CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, body TEXT NOT NULL, ended INTEGER)');
   this.sql.exec('CREATE INDEX IF NOT EXISTS match_ended ON matches(ended)');
   this.sql.exec('CREATE TABLE IF NOT EXISTS active (uid TEXT PRIMARY KEY, match_id TEXT NOT NULL)');
   this.sql.exec('CREATE INDEX IF NOT EXISTS active_match ON active(match_id)');
   this.sql.exec('CREATE TABLE IF NOT EXISTS queue (uid TEXT PRIMARY KEY, at INTEGER NOT NULL, seen INTEGER NOT NULL, rating INTEGER NOT NULL)');
   this.sql.exec('CREATE INDEX IF NOT EXISTS queue_rating ON queue(rating,at)');
   this.sql.exec('CREATE INDEX IF NOT EXISTS queue_seen ON queue(seen)');
   this.sql.exec('CREATE TABLE IF NOT EXISTS pairs (day TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(day,a,b))');
  });
 }
 one(q,...a){return this.sql.exec(q,...a).toArray()[0]}
 all(q,...a){return this.sql.exec(q,...a).toArray()}
 exec(q,...a){this.sql.exec(q,...a)}
 rate(uid,t){
  if(t-this.lastCleanup>60000){for(const [id,b] of this.limits)if(t-b.at>60000)this.limits.delete(id)}
  if(this.limits.size>10000&&!this.limits.has(uid))fail('Сервер временно занят',503);
  const old=this.limits.get(uid),b=!old||t-old.at>=10000?{at:t,n:0}:old;
  b.n++;this.limits.set(uid,b);if(b.n>30)fail('Слишком много запросов',429);
 }
 rec(p,t,key=seasonKey(t)){return p.seasons[key]??=( {rating:935,wins:0,losses:0,draws:0})}
 getProfile(uid,t){
  const row=this.one('SELECT body FROM profiles WHERE id=?',uid);
  if(row){const p=JSON.parse(row.body);if(!p.seasons[seasonKey(t)]){this.rec(p,t);this.saveProfile(p,t)}return p}
  const owned=starter(),deck=[];
  for(const id of owned){const x=E.byId.get(id).x;if(deck.length>=25)break;if(x==='agent'&&deck.some(k=>E.byId.get(k).x==='agent')||x==='hero'&&deck.filter(k=>E.byId.get(k).x==='hero').length>=2)continue;deck.push(id)}
  if(!validDeck(deck,0,owned))throw Error('Invalid starter deck');
  const p={id:uid,name:'Новый клуб',logo:'flare',clubNamed:false,coins:300,owned,coaches:['tac'],team:0,coach:'tac',deck,seasons:{},receipts:[]};
  this.saveProfile(p,t);return p
 }
 saveProfile(p,t){const r=this.rec(p,t);this.exec('INSERT INTO profiles(id,body,season,rating,games) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,season=excluded.season,rating=excluded.rating,games=excluded.games',p.id,JSON.stringify(p),seasonKey(t),r.rating,r.wins+r.losses+r.draws)}
 pub(p,t){return {name:clubName(p),logo:crestOf(p),needsClubName:unnamed(p),coins:p.coins,owned:p.owned,coaches:p.coaches,team:p.team,coach:p.coach,deck:p.deck,season:seasonKey(t),...this.rec(p,t)}}
 matchFor(uid){const row=this.one('SELECT m.body FROM active a JOIN matches m ON m.id=a.match_id WHERE a.uid=?',uid);return row?JSON.parse(row.body):null}
 storeMatch(m){this.exec('INSERT INTO matches(id,body,ended) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,ended=excluded.ended',m.id,JSON.stringify(m),m.ended??null)}
 queueFor(uid){return this.one('SELECT uid,at,seen,rating FROM queue WHERE uid=?',uid)}
 cleanup(t){
  if(t-this.lastCleanup<60000)return;
  this.exec('DELETE FROM queue WHERE seen<? OR at<?',t-40000,t-120000);
  this.exec('DELETE FROM active WHERE match_id IN (SELECT id FROM matches WHERE ended<?)',t-3600000);
  this.exec('DELETE FROM matches WHERE ended<?',t-3600000);
  this.exec('DELETE FROM pairs WHERE day<?',dayKey(t-2*86400000));
 }
 settle(m,t){
  if(m.phase!=='over'||m.settled)return;
  m.settled=true;m.ended=t;
  const ps=m.players.map(id=>this.getProfile(id,t)),rs=ps.map(p=>this.rec(p,t,m.season)),[a,b]=m.players.slice().sort(),old=this.one('SELECT n FROM pairs WHERE day=? AND a=? AND b=?',m.day,a,b)?.n||0;
  const winner=m.forfeit!==null?1-m.forfeit:m.wins[0]>m.wins[1]?0:m.wins[1]>m.wins[0]?1:null;
  const scored=m.plays.every(n=>n>=3)&&old<3,rating0=rs.map(r=>r.rating);
  if(scored){
   this.exec('INSERT INTO pairs(day,a,b,n) VALUES(?,?,?,1) ON CONFLICT(day,a,b) DO UPDATE SET n=n+1',m.day,a,b);
   const expect=1/(1+Math.pow(10,(rs[1].rating-rs[0].rating)/400)),score=winner===null?.5:winner===0?1:0,delta=Math.round(24*(score-expect));
   rs[0].rating=Math.max(0,rs[0].rating+delta);rs[1].rating=Math.max(0,rs[1].rating-delta);
   for(let i=0;i<2;i++){if(winner===null)rs[i].draws++;else if(winner===i)rs[i].wins++;else rs[i].losses++;ps[i].coins+=winner===null?25:winner===i?60:15;this.saveProfile(ps[i],t)}
  }else if(m.forfeit!==null){const r=rs[m.forfeit];r.rating=Math.max(0,r.rating-12);r.losses++;this.saveProfile(ps[m.forfeit],t)}
  m.ratingDelta=rs.map((r,i)=>r.rating-rating0[i]);m.scored=scored;
 }
 advanceMatch(m,t){
  if(!m||m.phase==='over')return m;
  const seq=m.seq;
  // Advance against actual saved deadlines, including time spent offline.
  for(let n=0;n<16&&m.phase!=='over'&&m.deadline<=t;n++)advance(m,m.deadline);
  if(m.seq!==seq){this.settle(m,t);this.storeMatch(m)}
  return m
 }
 findMatch(p,q,t){
  const tol=tolerance(t,q.at);
  const rows=this.all('SELECT uid,at,seen,rating FROM queue WHERE uid<>? AND seen>=? AND at>=? AND rating BETWEEN ? AND ? ORDER BY at LIMIT 100',p.id,t-40000,t-120000,q.rating-tol,q.rating+tol);
  for(const r of rows){
   if(Math.abs(r.rating-q.rating)>tolerance(t,r.at))continue;
   const rival=this.getProfile(r.uid,t);
   if(!validDeck(rival.deck,rival.team,rival.owned)||!rival.coaches.includes(rival.coach)){this.exec('DELETE FROM queue WHERE uid=?',r.uid);continue}
   const m=makeMatch([p,rival],t);m.season=seasonKey(t);m.day=dayKey(t);
   this.storeMatch(m);
   for(const id of m.players){this.exec('INSERT INTO active(uid,match_id) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET match_id=excluded.match_id',id,m.id);this.exec('DELETE FROM queue WHERE uid=?',id)}
   return m
  }
  return null
 }
 state(uid,t){
  let m=this.advanceMatch(this.matchFor(uid),t),p=this.getProfile(uid,t),q=this.queueFor(uid);
  if(q&&(q.seen<t-40000||q.at<t-120000)){this.exec('DELETE FROM queue WHERE uid=?',uid);q=null}
  if(q){
   if(t-q.seen>=10000){this.exec('UPDATE queue SET seen=? WHERE uid=?',t,uid);q.seen=t}
   const found=this.findMatch(p,q,t);if(found){m=found;q=null}
  }
  let game=null;
  if(m){const s=m.players.indexOf(uid);if(s<0)throw Error('Invalid match membership');const rival=this.getProfile(m.players[1-s],t);game={...view(m,s),rival:clubName(rival),rivalLogo:crestOf(rival),ratingDelta:m.ratingDelta?.[s],scored:m.scored}}
  return {rules:RULES,profile:this.pub(p,t),queue:q?{seconds:Math.floor((t-q.at)/1000)}:null,game,now:t}
 }
 inactive(p,t){const m=this.advanceMatch(this.matchFor(p.id),t),q=this.queueFor(p.id);if(q&&q.seen>=t-40000&&q.at>=t-120000||m&&m.phase!=='over')fail('Закончите поиск или матч')}
 owned(p,c){return c.coach?p.coaches.includes(c.coach):p.owned.includes(c.id)}
 grant(p,c){if(c.coach)p.coaches.push(c.coach);else p.owned.push(c.id)}
 pack(p,k,t){
  this.inactive(p,t);const b=Object.hasOwn(PACKS,k)?PACKS[k]:null;if(!b||p.coins<b.cost)fail('Недостаточно монет');
  p.coins-=b.cost;const tiers=Array.from({length:5},()=>{let n=randomInt(100);for(let i=0;i<4;i++){if(n<b.w[i])return i;n-=b.w[i]}return 3});
  if(b.min&&!tiers.some(r=>r>=b.min))tiers[0]=randomInt(5)===0?3:2;
  return tiers.map(r=>{const pool=POOL.filter(c=>rarity(c)===r),c=pool[randomInt(pool.length)],dup=this.owned(p,c);if(dup)p.coins+=dupes[r];else this.grant(p,c);return {id:c.id,dup,coins:dup?dupes[r]:0}})
 }
 spend(p,route,b,t){
  if(typeof b.request!=='string'||!/^([a-f0-9-]{36})$/i.test(b.request))fail('Неверный код операции');
  const arg=route==='/pack'?b.kind:b.id;
  const old=p.receipts.find(r=>r.key===b.request);
  if(old){if(old.route!==route||old.arg!==arg)fail('Код операции уже использован');return {...this.state(p.id,t),...(old.items?{items:old.items}:{})}}
  let items;if(route==='/pack')items=this.pack(p,b.kind,t);
  else{this.inactive(p,t);const c=POOL.find(c=>c.id===b.id);if(!c||this.owned(p,c))fail('Карта уже есть или недоступна');const price=prices[rarity(c)];if(p.coins<price)fail('Недостаточно монет');p.coins-=price;this.grant(p,c)}
  p.receipts=[...p.receipts.slice(-127),{key:b.request,route,arg,items}];this.saveProfile(p,t);
  return {...this.state(p.id,t),...(items?{items}:{})}
 }
 api(uid,route,b,t=this.clock()){
  if(!validId(uid)||!routes.has(route)||!b||typeof b!=='object'||Array.isArray(b))fail('Неверный запрос');
  this.rate(uid,t);
  const cleanupDue=t-this.lastCleanup>=60000;
  const result=this.storage.transactionSync(()=>{
   this.cleanup(t);
   let p=this.getProfile(uid,t);
   // Resolve elapsed turns before checking actions and before modifying profiles.
   const m=this.advanceMatch(this.matchFor(uid),t);
   p=this.getProfile(uid,t);
   switch(route){
    case '/state':return this.state(uid,t);
    case '/queue':{
     if(m&&m.phase!=='over')return this.state(uid,t);
     if(!validDeck(p.deck,p.team,p.owned)||!p.coaches.includes(p.coach))fail('Соберите допустимую колоду из 25 карт');
     const q=this.queueFor(uid);
     if(!q||q.seen<t-40000||q.at<t-120000){this.exec('DELETE FROM active WHERE uid=?',uid);this.exec('INSERT INTO queue(uid,at,seen,rating) VALUES (?,?,?,?) ON CONFLICT(uid) DO UPDATE SET at=excluded.at,seen=excluded.seen,rating=excluded.rating',uid,t,t,this.rec(p,t).rating)}
     return this.state(uid,t)
    }
    case '/cancel':this.exec('DELETE FROM queue WHERE uid=?',uid);return this.state(uid,t);
    case '/action':{
     if(!m||m.id!==b.match||b.seq!==m.seq)fail('Состояние матча изменилось. Повторите действие.',409);
     try{action(m,m.players.indexOf(uid),b.action,t)}catch(e){fail(e.message)}
     this.settle(m,t);this.storeMatch(m);return this.state(uid,t)
    }
    case '/deck':{
     this.inactive(p,t);if(!validDeck(b.cards,b.team,p.owned)||!p.coaches.includes(b.coach))fail('Недопустимая колода');
     p.deck=b.cards.slice();p.team=b.team;p.coach=b.coach;this.saveProfile(p,t);return this.state(uid,t)
    }
    case '/club':{
     this.inactive(p,t);const name=normalizeName(b.name);
     if(!CRESTS.has(b.logo))fail('Выберите доступную эмблему');
     if(p.name!==name||p.logo!==b.logo||!p.clubNamed){p.name=name;p.logo=b.logo;p.clubNamed=true;this.saveProfile(p,t)}
     return this.state(uid,t)
    }
    case '/pack':case '/purchase':return this.spend(p,route,b,t);
    case '/leaderboard':{
     const k=seasonKey(t),rows=this.all('SELECT body FROM profiles WHERE season=? AND games>0 ORDER BY rating DESC,games DESC,id LIMIT 100',k);
     return {season:k,leaders:rows.map(r=>{const p=JSON.parse(r.body);return {name:clubName(p),logo:crestOf(p),...p.seasons[k]}})}
    }
   }
  });
  if(cleanupDue)this.lastCleanup=t;
  return result
 }
}
