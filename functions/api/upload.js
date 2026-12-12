import {verifyFirebaseToken,json} from '../_lib/auth.js';
export async function onRequestPost({request,env}){
 try{
  const user=await verifyFirebaseToken(request,env),form=await request.formData(),file=form.get('audio');
  if(!(file instanceof File)||file.size>30*1024*1024||!/^audio\/(mpeg|mp3|wav|x-wav|mp4|aac)$/.test(file.type))return json({error:'Unsupported audio file or file exceeds 30 MB'},400);
  const title=String(form.get('title')||'').trim().slice(0,120),artist=String(form.get('artist')||'').trim().slice(0,120);
  if(!title||!artist)return json({error:'Title and artist are required'},400);
  const id=crypto.randomUUID(),key=`pending/${user.uid}/${id}`;
  await env.MUSIC_BUCKET.put(key,file.stream(),{httpMetadata:{contentType:file.type,cacheControl:'private, no-store'},customMetadata:{owner:user.uid}});
  const doc={id,title,artist,ownerUid:user.uid,objectKey:key,access:['free','vip','paid'].includes(form.get('access'))?form.get('access'):'free',price:Math.max(0,Number(form.get('price')||0)),lyrics:String(form.get('lyrics')||'').slice(0,30000),status:'pending',createdAt:new Date().toISOString()};
  const r=await fetch(`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/songs?documentId=${id}`,{method:'POST',headers:{Authorization:`Bearer ${request.headers.get('Authorization').slice(7)}`,'Content-Type':'application/json'},body:JSON.stringify({fields:Object.fromEntries(Object.entries(doc).map(([k,v])=>[k,{stringValue:String(v)}]))})});
  if(!r.ok){await env.MUSIC_BUCKET.delete(key);return json({error:'Could not save song metadata'},502);}
  return json({ok:true,id,status:'pending'});
 }catch(e){return json({error:e.message||'Upload failed'},401);}
}