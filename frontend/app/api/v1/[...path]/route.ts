import { NextRequest } from "next/server";
import { origin } from "../../../../server";

async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const photoOrProduct =
    /^\/api\/v1\/products(?:\/[a-z0-9-]+(?:\/photo)?)?$/.test(pathname);
  if (
    !(request.method === "GET" && photoOrProduct) &&
    !(request.method === "GET" && pathname === "/api/v1/delivery") &&
    !(
      request.method === "POST" &&
      [
        "/api/v1/orders",
        "/api/v1/delivery/suggest",
        "/api/v1/delivery/estimate",
      ].includes(pathname)
    )
  ) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const headers = new Headers();
  for (const header of ["content-type", "idempotency-key"]) {
    const value = request.headers.get(header);
    if (value) headers.set(header, value);
  }
  try {
    const upstream = await fetch(origin + pathname + search, {
      method: request.method,
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(9000),
      ...(request.body ? { body: request.body, duplex: "half" as const } : {}),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type":
          upstream.headers.get("content-type") || "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
export { proxy as GET, proxy as POST };
