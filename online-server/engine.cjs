'use strict';
const {randomInt,randomUUID}=require('node:crypto');
const cards=require('./catalogue.json');
const byId=new Map(cards.map(c=>[c.id,c]));
const COACHES=['tac','att','sel','def','ctr'], ROWS=['atk','def'];
const RULES=7, SIZE=25, TURN=30000, MULL=25000, ROUND=3200;
const other=s=>s===0?1:0;
const fail=msg=>{throw new Error(msg)};
function shuffle(list){let a=list.slice();for(let i=a.length-1;i>0;i--){let j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a}
function starter(){return cards.filter(c=>c.t===0&&Number(c.id.slice(1))<=123).sort((a,b)=>a.r-b.r).slice(0,30).map(c=>c.id)}
function validDeck(ids,team,owned){
 return Array.isArray(ids)&&ids.length===SIZE&&new Set(ids).size===SIZE&&Number.isInteger(team)&&team>=0&&team<=2&&ids.every(id=>typeof id==='string'&&owned.includes(id)&&byId.has(id)&&(byId.get(id).special||byId.get(id).t===team))&&ids.filter(id=>byId.get(id).x==='hero').length<=2&&ids.filter(id=>byId.get(id).x==='agent').length<=1;
}
function makeMatch(users,now){
 const cfg=users.map(u=>({team:u.team,coach:u.coach})),deck=users.map(u=>shuffle(u.deck));
 const m={id:randomUUID(),players:users.map(u=>u.id),cfg,deck,hand:deck.map(d=>d.splice(0,11)),disc:[[],[]],rows:[{atk:[],def:[]},{atk:[],def:[]}],coachUsed:[false,false],coachBlocked:[false,false],coachBoost:[null,null],rowBoost:[{atk:false,def:false},{atk:false,def:false}],round:1,wins:[0,0],first:randomInt(2),turn:null,passed:[false,false],ready:[false,false],phase:'mull',deadline:now+MULL,seq:0,last:null,actions:[0,0],plays:[0,0],timeouts:[0,0],forfeit:null};
 return m;
}
function power(m,s,r){
 const row=m.rows[s][r],values=row.map(({id})=>byId.get(id).p);
 row.forEach(({id},i)=>{
  let c=byId.get(id);
  if(c.x==='bond'&&row.some(d=>d.id===c.pair)) values[i]*=2;
  else if(m.rowBoost[s][r]&&c.x!=='hero')values[i]*=2;
  else if(!m.rowBoost[s][r]&&!c.x&&row.some(d=>byId.get(d.id).x==='cap'))values[i]*=2;
  if(!c.x&&m.coachBoost[s]===r)values[i]+=3;
 });
 return values;
}
function total(m,s){return ROWS.flatMap(r=>power(m,s,r)).reduce((a,b)=>a+b,0)}
function draw(m,s){if(m.deck[s].length)m.hand[s].push(m.deck[s].shift())}
function begin(m,now){m.phase='play';m.turn=m.first;m.deadline=now+TURN;m.seq++}
function mull(m,s,ids,now){
 if(m.phase!=='mull'||m.ready[s]||!Array.isArray(ids)||ids.length>3||new Set(ids).size!==ids.length||!ids.every(id=>m.hand[s].includes(id)))fail('Недопустимая замена');
 m.hand[s]=m.hand[s].filter(id=>!ids.includes(id));ids.forEach(()=>draw(m,s));m.deck[s].push(...ids);m.ready[s]=true;m.seq++;
 if(m.ready.every(Boolean))begin(m,now);
}
function recall(m,s,r,tid){return m.rows[s][r].find(d=>d.id===tid&&d.owner===s&&!['hero','agent'].includes(byId.get(d.id).x))}
function canPlace(m,s,id,r,tid){
 if(!m.hand[s].includes(id)||!ROWS.includes(r))return false;
 const c=byId.get(id);if(c.row!=='any'&&c.row!==r)return false;
 const lane=m.rows[c.x==='agent'?other(s):s][r];
 if(c.x==='boost')return !m.rowBoost[s][r];
 if(c.x==='recall')return !!recall(m,s,r,tid);
 return lane.length<6&&!(c.x==='cap'&&lane.some(d=>byId.get(d.id).x==='cap'));
}
function recover(m,s){return m.disc[s].filter(id=>byId.has(id)&&!byId.get(id).x).sort((a,b)=>byId.get(b).p-byId.get(a).p||a.localeCompare(b))}
function canCoach(m,s){
 if(m.phase!=='play'||m.turn!==s||m.passed[s]||m.coachUsed[s]||m.coachBlocked?.[s])return false;
 const k=m.cfg[s].coach;if(k==='tac')return m.deck[s].length>0&&m.hand[s].length<m.hand[other(s)].length;if(k==='sel')return recover(m,s).length>0;if(k==='ctr')return !m.coachUsed[other(s)]&&!m.coachBlocked?.[other(s)];
 const r=k==='att'?'atk':'def';return m.rows[s][r].some(d=>!byId.get(d.id).x)||m.hand[s].some(id=>{const c=byId.get(id);return !c.x&&(c.row===r||c.row==='any')});
}
function finishRound(m,now){
 const a=total(m,0),b=total(m,1),winner=a>b?0:b>a?1:null;
 if(winner===null){m.wins[0]++;m.wins[1]++}else m.wins[winner]++;
 const reward=winner!==null&&m.deck[winner].length>0;if(reward)draw(m,winner);
 m.last={points:[a,b],winner,reward};m.phase='end';m.deadline=now+ROUND;m.seq++;
}
function after(m,s,now){
 if(!m.hand[s].length)m.passed[s]=true;
 if(m.passed.every(Boolean))return finishRound(m,now);
 m.turn=m.passed[other(s)]?s:other(s);m.deadline=now+TURN;m.seq++;
}
function nextRound(m,now){
 if(m.wins.some(w=>w>=2)||m.round>=3){m.phase='over';m.deadline=0;m.seq++;return}
 for(let s=0;s<2;s++)for(const r of ROWS){for(const c of m.rows[s][r])m.disc[c.owner].push(c.id);m.rows[s][r]=[]}
 m.round++;m.phase='play';m.coachBoost=[null,null];m.rowBoost=[{atk:false,def:false},{atk:false,def:false}];
 m.passed=m.hand.map(h=>!h.length);
 if(m.last.winner!==null)m.turn=other(m.last.winner);
 if(m.passed.every(Boolean))return finishRound(m,now);
 if(m.passed[m.turn])m.turn=other(m.turn);
 m.deadline=now+TURN;m.seq++;
}
function action(m,s,a,now){
 if(!a||typeof a!=='object')fail('Неверное действие');
 if(a.kind==='mull'){mull(m,s,a.ids,now);return}
 if(a.kind==='leave'&&m.phase!=='over'){m.forfeit=s;m.phase='over';m.deadline=0;m.seq++;return}
 if(m.phase!=='play'||m.turn!==s||m.passed[s])fail('Сейчас не ваш ход');
 if(a.kind==='coach'){
  if(!canCoach(m,s))fail('Тренер недоступен');
  const k=m.cfg[s].coach;
  if(k==='sel'&&!recover(m,s).includes(a.target))fail('Выберите обычную карту из своего сброса');
  m.coachUsed[s]=true;
  if(k==='tac')draw(m,s);else if(k==='sel'){const id=a.target;m.disc[s].splice(m.disc[s].indexOf(id),1);m.hand[s].push(id)}
  else if(k==='ctr'){m.coachBlocked=m.coachBlocked||[false,false];m.coachBlocked[other(s)]=true}
  else m.coachBoost[s]=k==='att'?'atk':'def';
 }else if(a.kind==='play'){
  if(!canPlace(m,s,a.id,a.row,a.target))fail('Карту нельзя сыграть сюда');
  const {id,row:r,target}=a,c=byId.get(id);m.hand[s].splice(m.hand[s].indexOf(id),1);m.plays[s]++;
  if(c.x==='boost'){m.rowBoost[s][r]=true;m.disc[s].push(id)}
  else if(c.x==='recall'){let targetCard=recall(m,s,r,target);m.rows[s][r].splice(m.rows[s][r].indexOf(targetCard),1);m.hand[s].push(target);m.disc[s].push(id)}
  else{m.rows[c.x==='agent'?other(s):s][r].push({id,owner:s});if(c.x==='agent'){draw(m,s);draw(m,s)}}
 }else if(a.kind==='pass')m.passed[s]=true;
 else fail('Неизвестное действие');
 m.actions[s]++;after(m,s,now);
}
function advance(m,now){
 if(m.phase==='over'||now<m.deadline)return;
 if(m.phase==='mull'){m.ready=[true,true];begin(m,now)}
 else if(m.phase==='end')nextRound(m,now);
 else if(m.phase==='play'){let s=m.turn;m.passed[s]=true;m.timeouts[s]++;after(m,s,now)}
}
function legalMoves(m,s,id){
 if(m.phase!=='play'||m.turn!==s||!m.hand[s].includes(id))return [];
 const c=byId.get(id);return ROWS.flatMap(row=>c.x==='recall'?m.rows[s][row].filter(d=>canPlace(m,s,id,row,d.id)).map(d=>({row,target:d.id})):canPlace(m,s,id,row)?[{row}]:[]);
}
function view(m,s){
 const o=other(s),order=[s,o];
 // Only own cards are returned; no deck order or rival hand leaks even at match completion.
 return {id:m.id,seq:m.seq,phase:m.phase,round:m.round,deadline:m.deadline,youTurn:m.turn===s,ready:m.ready[s],opReady:m.ready[o],hand:m.hand[s],counts:order.map(i=>({hand:m.hand[i].length,deck:m.deck[i].length,disc:m.disc[i].length})),rows:order.map(i=>Object.fromEntries(ROWS.map(r=>[r,m.rows[i][r].map((c,j)=>({id:c.id,power:power(m,i,r)[j],isYour:c.owner===s}))]))),points:order.map(i=>total(m,i)),wins:order.map(i=>m.wins[i]),coach:m.cfg[s].coach,coachUsed:m.coachUsed[s],coachBlocked:!!m.coachBlocked?.[s],canCoach:canCoach(m,s),coachTargets:m.cfg[s].coach==='sel'&&canCoach(m,s)?recover(m,s):[],opCoach:m.cfg[o].coach,opCoachUsed:m.coachUsed[o],opCoachBlocked:!!m.coachBlocked?.[o],rowBoost:order.map(i=>m.rowBoost[i]),legal:Object.fromEntries(m.hand[s].map(id=>[id,legalMoves(m,s,id)])),last:m.last&&{winner:m.last.winner===null?'tie':m.last.winner===s?'me':'op',reward:m.last.reward},result:m.phase==='over'?(m.forfeit!==null?(m.forfeit===s?'loss':'win'):m.wins[s]>m.wins[o]?'win':m.wins[s]<m.wins[o]?'loss':'draw'):null};
}
module.exports={cards,byId,COACHES,RULES,SIZE,starter,validDeck,makeMatch,action,advance,view,shuffle,power,total,canPlace,canCoach};
