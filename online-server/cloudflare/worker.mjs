import {DurableObject} from 'cloudflare:workers';
import E from '../engine.cjs';
import {LeagueStore,LeagueError,routes} from './league.mjs';
import {response,handle} from './http.mjs';
export class FootballLeague extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.store=new LeagueStore(ctx.storage)}
 async fetch(req){
  const route=new URL(req.url).pathname;
  if(route==='/health')return response({ok:true,rules:E.RULES,storage:'sqlite'});
  try{
   if(req.method!=='POST'||!routes.has(route))return response({error:'Неизвестный запрос'},404);
   const {uid,body}=await req.json();
   return response(this.store.api(uid,route,body));
  }catch(e){if(e instanceof LeagueError)return response({error:e.message},e.status);return response({error:'Сервер временно недоступен. Повторите позже.'},503)}
 }
}
export default {fetch(request,env){return handle(request,env)}};
