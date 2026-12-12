import {verifyFirebaseToken,json} from '../_lib/auth.js';
export async function onRequestGet({request,env}){
 try{
  const u=await verifyFirebaseToken(request,env),id=request.headers.get('X-Song-ID');
  if(u.claims.admin===true||u.claims.vip===true)return json({ok:true});
  // VIP entitlements are checked against a server-managed Firestore document.
  const url=`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${u.uid}/entitlements/vip`;
  const r=await fetch(url,{headers:{Authorization:request.headers.get('Authorization')}});
  if(r.ok){const d=await r.json();if(d.fields?.active?.booleanValue===true&&Number(d.fields?.expiresAt?.integerValue||0)>Date.now())return json({ok:true});}
  return json({error:'VIP membership required'},403);
 }catch(e){return json({error:e.message},401);}
}