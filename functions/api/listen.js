import {verifyFirebaseToken,json} from '../_lib/auth.js';
export async function onRequestPost({request,env}){
 try{
  const u=await verifyFirebaseToken(request,env),body=await request.json(),id=String(body.songId||'').replace(/[^a-zA-Z0-9_-]/g,'');
  if(!id)return json({error:'songId required'},400);
  // Minimal event logging; production analytics should use a queue and rate limits.
  const ref=`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/listens`;
  const r=await fetch(ref,{method:'POST',headers:{Authorization:request.headers.get('Authorization'),'Content-Type':'application/json'},body:JSON.stringify({fields:{uid:{stringValue:u.uid},songId:{stringValue:id},createdAt:{timestampValue:new Date().toISOString()}}})});
  return json({ok:r.ok},r.ok?200:502);
 }catch(e){return json({error:e.message},401);}
}