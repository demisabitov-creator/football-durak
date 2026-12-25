// Shared Telegram third-party authentication; no bot token or raw initData retained.
// Telegram third-party signature docs: https://core.telegram.org/bots/webapps#validating-data-for-third-party-use
const PROD_KEY='e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d';
const enc=new TextEncoder();
const maxAge=43200;
const idPattern=/^[1-9][0-9]{0,15}$/;
const fromHex=h=>Uint8Array.from(h.match(/../g),x=>parseInt(x,16));
let prodKey;
export async function verifyTelegram(raw,botId,now=Date.now(),testPublicKey=null){
 if(!idPattern.test(String(botId||''))||typeof raw!=='string'||raw.length>12000||!raw)return null;
 try{
  const p=new URLSearchParams(raw), names=new Set();
  for(const [k,v] of p){if(names.has(k)||!/^[a-z_][a-z0-9_]*$/.test(k))return null;names.add(k)}
  const ts=Number(p.get('auth_date')),sig=p.get('signature'),hash=p.get('hash');
  if(!/^[0-9]+$/.test(p.get('auth_date')||'')||!Number.isSafeInteger(ts)||ts<Math.floor(now/1000)-maxAge||ts>Math.floor(now/1000)+60||!sig||!/^[-_A-Za-z0-9]{86}={0,2}$/.test(sig)||!hash||!/^[a-f0-9]{64}$/.test(hash))return null;
  const bytes=Uint8Array.from(atob(sig.replace(/-/g,'+').replace(/_/g,'/').replace(/=+$/,'')+'=='),c=>c.charCodeAt(0));
  const parts=[...p.entries()].filter(([k])=>k!=='hash'&&k!=='signature').sort(([a],[b])=>a<b?-1:a>b?1:0);
  const msg=String(botId)+':WebAppData\n'+parts.map(([k,v])=>k+'='+v).join('\n');
  const key=testPublicKey|| (prodKey??=crypto.subtle.importKey('raw',fromHex(PROD_KEY),{name:'Ed25519'},false,['verify']));
  if(!await crypto.subtle.verify('Ed25519',await key,bytes,enc.encode(msg)))return null;
  const user=JSON.parse(p.get('user')||'null');
  if(!user||!Number.isSafeInteger(user.id)||user.id<=0||user.is_bot===true)return null;
  return String(user.id);
 }catch{return null}
}
