const GOOGLE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

const MAX_AUDIO_BYTES = 45 * 1024 * 1024;
const MAX_COVER_BYTES = 5 * 1024 * 1024;

const AUDIO_EXT_BY_TYPE = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
  "audio/webm": "webm",
};

const AUDIO_TYPE_BY_EXT = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  flac: "audio/flac",
  webm: "audio/webm",
};

const COVER_EXT_BY_TYPE = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const COVER_TYPE_BY_EXT = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function base64UrlToBytes(str) {
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJsonSegment(b64) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(b64)));
}

async function verifyAdminToken(request, projectId) {
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: "Missing Bearer token.", status: 401 };

  const parts = match[1].trim().split(".");
  if (parts.length !== 3) return { error: "Malformed auth token.", status: 401 };

  let header, payload;
  try {
    header = decodeJsonSegment(parts[0]);
    payload = decodeJsonSegment(parts[1]);
  } catch {
    return { error: "Invalid token encoding.", status: 401 };
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    header.alg !== "RS256" ||
    !header.kid ||
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    payload.exp <= now ||
    payload.iat > now + 60
  ) {
    return { error: "Invalid or expired Firebase token.", status: 401 };
  }

  const jwksRes = await fetch(GOOGLE_JWKS_URL, {
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!jwksRes.ok) return { error: "Failed to fetch Firebase signing keys.", status: 502 };

  const { keys } = await jwksRes.json();
  const jwk = Array.isArray(keys) ? keys.find((k) => k.kid === header.kid) : null;
  if (!jwk) return { error: "Signing key not found for token.", status: 401 };

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    base64UrlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );

  if (!valid) return { error: "Invalid token signature.", status: 401 };
  if (payload.admin !== true) return { error: "Admin claim required.", status: 403 };

  return { uid: payload.sub };
}

function slugify(str) {
  return (
    String(str || "track")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "track"
  );
}

function getExt(filename) {
  const parts = String(filename || "").toLowerCase().split(".");
  return parts.length > 1 ? parts.pop() : "";
}

export async function onRequestPost({ request, env }) {
  if (!env.BYOMUSIC_BUCKET) {
    return json(
      { error: 'R2 binding "BYOMUSIC_BUCKET" is missing. Bind it to bucket "byomusic" in Pages Settings.' },
      500
    );
  }
  if (!env.FIREBASE_PROJECT_ID) {
    return json(
      { error: 'Environment variable "FIREBASE_PROJECT_ID" is missing in Pages Settings.' },
      500
    );
  }

  const auth = await verifyAdminToken(request, env.FIREBASE_PROJECT_ID);
  if (auth.error) return json({ error: auth.error }, auth.status);

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return json({ error: "Expected multipart/form-data upload." }, 400);
  }

  const title = String(formData.get("title") || "").trim();
  const audio = formData.get("audio");
  const cover = formData.get("cover");

  if (!title || !(audio instanceof File) || !(cover instanceof File)) {
    return json({ error: "Missing title, audio file, or cover art." }, 400);
  }
  if (audio.size === 0 || audio.size > MAX_AUDIO_BYTES) {
    return json({ error: "Audio file must be between 1 byte and 45 MB." }, 400);
  }
  if (cover.size === 0 || cover.size > MAX_COVER_BYTES) {
    return json({ error: "Cover art must be between 1 byte and 5 MB." }, 400);
  }

  const rawAudioType = (audio.type || "").split(";")[0].toLowerCase();
  const rawAudioExt = getExt(audio.name);
  const audioExt = AUDIO_EXT_BY_TYPE[rawAudioType] || (AUDIO_TYPE_BY_EXT[rawAudioExt] ? rawAudioExt : null);
  const audioContentType = audioExt ? (AUDIO_TYPE_BY_EXT[audioExt] || rawAudioType) : null;
  if (!audioExt || !audioContentType) {
    return json({ error: "Unsupported audio format. Use MP3, WAV, M4A, OGG, FLAC, or WebM." }, 400);
  }

  const rawCoverType = (cover.type || "").split(";")[0].toLowerCase();
  const rawCoverExt = getExt(cover.name);
  const coverExt = COVER_EXT_BY_TYPE[rawCoverType] || (COVER_TYPE_BY_EXT[rawCoverExt] ? rawCoverExt : null);
  const coverContentType = coverExt ? (COVER_TYPE_BY_EXT[coverExt] || rawCoverType) : null;
  if (!coverExt || !coverContentType) {
    return json({ error: "Unsupported cover format. Use JPG, PNG, or WebP." }, 400);
  }

  const id = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const slug = slugify(title);
  const audioKey = `audio/${id}-${slug}.${audioExt}`;
  const coverKey = `covers/${id}-${slug}.${coverExt}`;

  await env.BYOMUSIC_BUCKET.put(audioKey, await audio.arrayBuffer(), {
    httpMetadata: {
      contentType: audioContentType,
      cacheControl: "public, max-age=31536000, immutable",
    },
  });

  try {
    await env.BYOMUSIC_BUCKET.put(coverKey, await cover.arrayBuffer(), {
      httpMetadata: {
        contentType: coverContentType,
        cacheControl: "public, max-age=31536000, immutable",
      },
    });
  } catch (err) {
    await env.BYOMUSIC_BUCKET.delete(audioKey).catch(() => {});
    return json({ error: `Cover upload failed: ${err.message}` }, 500);
  }

  const origin = new URL(request.url).origin;
  const encodePath = (k) => k.split("/").map(encodeURIComponent).join("/");
  const publicBase = (env.PUBLIC_MEDIA_BASE || "").replace(/\/$/, "");

  const audioUrl = publicBase
    ? `${publicBase}/${encodePath(audioKey)}`
    : `${origin}/api/media/${encodePath(audioKey)}`;
  const coverUrl = publicBase
    ? `${publicBase}/${encodePath(coverKey)}`
    : `${origin}/api/media/${encodePath(coverKey)}`;
  const downloadUrl = `${origin}/api/media/${encodePath(audioKey)}?download=1`;

  return json({ ok: true, audioKey, coverKey, audioUrl, coverUrl, downloadUrl }, 201);
}
