export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const formData = await request.formData();
    const title = (formData.get("title") || "").toString().trim();
    const artist = (formData.get("artist") || "").toString().trim();
    const genre = (formData.get("genre") || "").toString().trim();
    const audio = formData.get("audio");
    const cover = formData.get("cover");

    if (!title || !artist || !audio || !cover) {
      return Response.json(
        { error: "Missing required fields (title, artist, audio, cover)." },
        { status: 400 }
      );
    }

    if (!env.byomusic_bucket) {
      return Response.json(
        { error: "R2 binding 'byomusic_bucket' is not configured." },
        { status: 500 }
      );
    }

    const stamp = Date.now();
    const safeSlug = `${artist}-${title}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    const audioExt = (audio.name?.split(".").pop() || "mp3").toLowerCase();
    const coverExt = (cover.name?.split(".").pop() || "jpg").toLowerCase();

    const audioKey = `tracks/${stamp}-${safeSlug}.${audioExt}`;
    const coverKey = `covers/${stamp}-${safeSlug}.${coverExt}`;

    await env.byomusic_bucket.put(audioKey, await audio.arrayBuffer(), {
      httpMetadata: { contentType: audio.type || "audio/mpeg" },
      customMetadata: { title, artist, genre },
    });

    await env.byomusic_bucket.put(coverKey, await cover.arrayBuffer(), {
      httpMetadata: { contentType: cover.type || "image/jpeg" },
      customMetadata: { title, artist, genre },
    });

    // Replace with your public R2 bucket domain or /api/file proxy route if private
    const publicBase = env.R2_PUBLIC_URL ? env.R2_PUBLIC_URL.replace(/\/+$/, "") : "";
    const audioUrl = publicBase ? `${publicBase}/${audioKey}` : `/api/file?key=${encodeURIComponent(audioKey)}`;
    const coverUrl = publicBase ? `${publicBase}/${coverKey}` : `/api/file?key=${encodeURIComponent(coverKey)}`;

    return Response.json({
      ok: true,
      audioKey,
      coverKey,
      audioUrl,
      coverUrl,
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || "Upload handler failed." },
      { status: 500 }
    );
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Allow": "POST, OPTIONS",
    },
  });
}
