import {verifyFirebaseToken,json} from '../../_lib/auth.js';
export async function onRequestGet({request,params,env}){
 try{
  const user=await verifyFirebaseToken(request,env),id=String(params.id||'').replace(/[^a-zA-Z0-9_-]/g,'');
  const r=await fetch(`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/songs/${id}`,{headers:{Authorization:request.headers.get('Authorization')}});
  if(!r.ok)return json({error:'Song not found'},404);const d=await r.json(),f=d.fields||{},v=k=>f[k]?.stringValue||'';
  if(v('status')!=='published')return json({error:'Not available'},404);
  if(v('ownerUid')!==user.uid&&!user.claims.admin)return json({error:'Purchase or VIP entitlement required'},403);
  const obj=await env.MUSIC_BUCKET.get(v('objectKey'));if(!obj)return json({error:'Audio missing'},404);
  return new Response(obj.body,{headers:{'Content-Type':obj.httpMetadata?.contentType||'audio/mpeg','Content-Disposition':`attachment; filename="${id}.mp3"`,'Cache-Control':'no-store'}});
 }catch(e){return json({error:e.message},401);}
}