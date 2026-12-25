import E from '../engine.cjs';
import {LeagueError,routes} from './league.mjs';
import {verifyTelegram} from './auth.mjs';
const ORIGIN='https://demisabitov-creator.github.io', MAX_BODY=16000;
const idRegex=/^[1-9][0-9]{0,15}$/;
export const response=(body,status=200,cors=false)=>new Response(body===null?null:JSON.stringify(body),{status,headers:{
 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 ...(cors?{'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'Content-Type, X-Telegram-Init','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Max-Age':'3600','Vary':'Origin'}:{})
}});
async function readJson(r){
 if(!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||''))throw new LeagueError('Неверный формат запроса',415);
 if(Number(r.headers.get('content-length')||0)>MAX_BODY)throw new LeagueError('Слишком большой запрос',413);
 const reader=r.body?.getReader();if(!reader)throw new LeagueError('Неверный запрос');
 let total=0;const chunks=[];try{
  while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BODY){await reader.cancel();throw new LeagueError('Слишком большой запрос',413)}chunks.push(value)}
 }finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength}
 try{const b=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!b||typeof b!=='object'||Array.isArray(b))throw Error();return b}catch{throw new LeagueError('Неверный запрос')}
}
export async function handle(request,env,{verify=verifyTelegram,now=Date.now()}={}){
 const route=new URL(request.url).pathname,cors=request.headers.get('origin')===ORIGIN;
 try{
  if(request.method==='OPTIONS')return response(null,cors?204:403,cors);
  if(!env.LEAGUE||!idRegex.test(String(env.TELEGRAM_BOT_ID||'')))return response({error:'Сервер ещё настраивается'},503,cors);
  const namespace=env.LEAGUE.get(env.LEAGUE.idFromName('football-ranked-v1'));
  if(route==='/health'&&request.method==='GET'){
   const res=await namespace.fetch('https://league.internal/health');if(!res.ok)return response({ok:false},503,cors);
   const j=await res.json();return response({ok:!!j.ok,rules:E.RULES,storage:j.storage,telegram:true},res.ok?200:503,cors)
  }
  if(request.method!=='POST'||!cors)return response({error:'Доступ запрещён'},403,cors);
  if(!routes.has(route))return response({error:'Неизвестный запрос'},404,cors);
  const uid=await verify(request.headers.get('x-telegram-init'),env.TELEGRAM_BOT_ID,now);
  if(!uid||!idRegex.test(uid))return response({error:'Откройте игру через Telegram-бота или переоткройте сессию.'},401,cors);
  const body=await readJson(request);
  // Only authenticated identity and bounded action are sent to the isolated Durable Object.
  const r=await namespace.fetch('https://league.internal'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({uid,body})});
  return response(await r.json(),r.status,cors)
 }catch(e){return response({error:e instanceof LeagueError?e.message:'Сервер временно недоступен. Повторите позже.'},e instanceof LeagueError?e.status:503,cors)}
}
