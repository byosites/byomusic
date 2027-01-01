const GOOGLE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

function parseKey(params) {
  const raw = Array.isArray(params.key) ? params.key : [params.key].filter(Boolean);
  const segments = [];
  for (const part of raw) {
    let decoded;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!decoded || decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\")) {
      return null;
    }
    segments.push(decoded);
  }
  return segments.length ? { key: segments.join("/"), filename: segments[segments.length - 1] } : null;
}

function base64UrlToBytes(str) {
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function isAdmin(request, projectId) {
  const match = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!match || !projectId) return false;
  const parts = match[1].trim().split(".");
  if (parts.length !== 3) return false;

  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
    const now = Math.floor(Date.now() / 1000);
    if (
      header.alg !== "RS256" ||
      !header.kid ||
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      payload.exp <= now ||
      payload.iat > now + 60 ||
      payload.admin !== true
    ) {
      return false;
    }
    const jwksRes = await fetch(GOOGLE_JWKS_URL, {
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    if (!jwksRes.ok) return false;
    const { keys } = await jwksRes.json();
    const jwk = Array.isArray(keys) ? keys.find((k) => k.kid === header.kid) : null;
    if (!jwk) return false;

    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    return crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      base64UrlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    return false;
  }
}

async function serveObject({ request, env, params }, headOnly = false) {
  if (!env.BYOMUSIC_BUCKET) return new Response("Missing BYOMUSIC_BUCKET binding", { status: 500 });
  const parsed = parseKey(params);
  if (!parsed) return new Response("Invalid key", { status: 400 });

  let object;
  try {
    object = await env.BYOMUSIC_BUCKET.get(parsed.key, { range: request.headers });
  } catch (err) {
    if (String(err).includes("(10039)")) {
      return new Response("Range Not Satisfiable", { status: 416 });
    }
    throw err;
  }

  if (!object) return new Response("Not found", { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("X-Content-Type-Options", "nosniff");

  const url = new URL(request.url);
  if (url.searchParams.get("download") === "1") {
    const safeName = parsed.filename.replace(/["\r\n]/g, "");
    headers.set("Content-Disposition", `attachment; filename="${safeName}"`);
  }

  if (request.headers.has("Range") && object.range) {
    const start =
      typeof object.range.suffix === "number"
        ? Math.max(0, object.size - object.range.suffix)
        : (object.range.offset ?? 0);
    const length =
      typeof object.range.suffix === "number"
        ? Math.min(object.size, object.range.suffix)
        : (object.range.length ?? object.size - start);
    if (length <= 0) return new Response("Range Not Satisfiable", { status: 416 });
    headers.set("Content-Range", `bytes ${start}-${start + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(headOnly ? null : object.body, { status: 206, headers });
  }

  headers.set("Content-Length", String(object.size));
  return new Response(headOnly ? null : object.body, { status: 200, headers });
}

export async function onRequestGet(ctx) {
  return serveObject(ctx, false);
}

export async function onRequestHead(ctx) {
  return serveObject(ctx, true);
}

export async function onRequestDelete({ request, env, params }) {
  if (!env.BYOMUSIC_BUCKET) return new Response("Missing BYOMUSIC_BUCKET binding", { status: 500 });
  const allowed = await isAdmin(request, env.FIREBASE_PROJECT_ID);
  if (!allowed) return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });

  const parsed = parseKey(params);
  if (!parsed) return new Response(JSON.stringify({ error: "Invalid key" }), { status: 400 });

  await env.BYOMUSIC_BUCKET.delete(parsed.key);
  return new Response(JSON.stringify({ ok: true, deleted: parsed.key }), {
    headers: { "Content-Type": "application/json" },
  });
}
