'use strict';
const assert=require('node:assert/strict'),E=require('./engine.cjs');
const now=1000, ordinary=E.cards.filter(c=>!c.x).sort((a,b)=>a.p-b.p),low=ordinary[0].id,high=ordinary.at(-1).id,hero=E.cards.find(c=>c.x==='hero').id,agent=E.cards.find(c=>c.x==='agent').id;
function match(a,b){
  const m=E.makeMatch([{id:'a',team:0,coach:a,deck:E.starter().slice(0,25)},{id:'b',team:0,coach:b,deck:E.starter().slice(0,25)}],now);
  m.phase='play';m.turn=0;
  m.hand=[[ordinary[1].id],[ordinary[2].id]];m.deck=[[ordinary[3].id],[ordinary[4].id]];
  m.disc=[[high,low,hero,agent],[]];return m;
}
{
 const m=match('sel','tac');
 assert.deepEqual(E.view(m,0).coachTargets,[high,low]);
 assert.deepEqual(E.view(m,1).coachTargets,[]);
 for(const target of [undefined,hero,agent,'bogus',ordinary[2].id]){
   const before=JSON.stringify(m);assert.throws(()=>E.action(m,0,{kind:'coach',target},now));assert.equal(JSON.stringify(m),before);
 }
 E.action(m,0,{kind:'coach',target:low},now);
 assert(m.hand[0].includes(low));assert(!m.disc[0].includes(low));assert(m.disc[0].includes(high));assert(m.coachUsed[0]);assert.equal(m.turn,1);assert.equal(m.plays[0],0);
 m.turn=0;assert.throws(()=>E.action(m,0,{kind:'coach',target:high},now));
}
for(const otherCoach of E.COACHES){
 const m=match('ctr',otherCoach);assert(E.canCoach(m,0));
 E.action(m,0,{kind:'coach'},now);assert(m.coachUsed[0]);assert(m.coachBlocked[1]);assert.equal(m.turn,1);assert.equal(m.plays[0],0);assert(!E.canCoach(m,1));assert.throws(()=>E.action(m,1,{kind:'coach',target:low},now));
 assert(E.view(m,1).coachBlocked);assert(!E.view(m,1).canCoach);
 m.phase='end';m.last={winner:0};m.deadline=now;E.advance(m,now);assert.equal(m.round,2);assert(m.coachBlocked[1]);assert(!E.canCoach(m,1));
 const fresh=match('ctr',otherCoach);fresh.coachUsed[1]=true;fresh.coachBoost[1]='atk';
 const before=JSON.stringify(fresh);assert(!E.canCoach(fresh,0));assert.throws(()=>E.action(fresh,0,{kind:'coach'},now));assert.equal(JSON.stringify(fresh),before);
}
console.log('PASS: selected discard return, target validation, once per match, all five counter targets, first counter wins, no retroactive cancellation, block survives rounds, no qualifying plays.');
