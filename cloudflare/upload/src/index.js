export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const key = u.searchParams.get("key");
    if (u.pathname === "/create") {
      const up = await env.FILES.createMultipartUpload(key, { httpMetadata: { contentType: u.searchParams.get("type") }, customMetadata: { mtime: u.searchParams.get("mtime") } });
      return Response.json({ uploadId: up.uploadId });
    }
    const up = env.FILES.resumeMultipartUpload(key, u.searchParams.get("id"));
    if (u.pathname === "/part") return Response.json(await up.uploadPart(Number(u.searchParams.get("n")), await request.arrayBuffer()));
    if (u.pathname === "/complete") { const o = await up.complete(await request.json()); return Response.json({ size: o.size, etag: o.etag }); }
    return new Response("not found", { status: 404 });
  },
};
