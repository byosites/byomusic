async function getSongDoc(projectId, songId) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/songs/${encodeURIComponent(songId)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const doc = await res.json();
  const f = doc.fields || {};
  return {
    status: f.status?.stringValue || '',
    r2Key: f.r2Key?.stringValue || '',
    contentType: f.contentType?.stringValue || 'audio/mpeg'
  };
}

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const songId = String(params.id || '').trim();

  if (!songId || !env.BYOMUSIC_BUCKET || !env.FIREBASE_PROJECT_ID) {
    return new Response('Bad Request', { status: 400 });
  }

  const song = await getSongDoc(env.FIREBASE_PROJECT_ID, songId);
  if (!song || song.status !== 'published' || !song.r2Key) {
    return new Response('Track not found or not published', { status: 404 });
  }

  const rangeHeader = request.headers.get('Range');
  const object = await env.BYOMUSIC_BUCKET.get(song.r2Key, rangeHeader ? { range: rangeHeader } : undefined);

  if (!object || !object.body) {
    return new Response('Audio object missing in storage', { status: 404 });
  }

  const headers = new Headers();
  headers.set('Content-Type', song.contentType);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'public, max-age=3600');

  if (rangeHeader && object.range) {
    const start = object.range.offset ?? 0;
    const end = object.range.end ?? object.size - 1;
    headers.set('Content-Range', `bytes ${start}-${end}/${object.size}`);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(object.body, { status: 206, headers });
  }

  headers.set('Content-Length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}
