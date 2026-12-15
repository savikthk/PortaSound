import { NextRequest } from "next/server";
import { origin } from "../../../../server";

async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (
    !/^\/api\/v1\/(products(?:\/[a-z0-9-]+)?|orders|admin\/(?:orders(?:\/[a-f0-9-]+)?|stock(?:\/adjustments)?))$/.test(
      pathname,
    )
  ) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const headers = new Headers();
  for (const header of ["content-type", "idempotency-key", "authorization"]) {
    const value = request.headers.get(header);
    if (
      value &&
      (header !== "authorization" || pathname.startsWith("/api/v1/admin/"))
    )
      headers.set(header, value);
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
        ...(upstream.status === 401
          ? {
              "WWW-Authenticate":
                upstream.headers.get("WWW-Authenticate") || "Bearer",
            }
          : {}),
      },
    });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
export { proxy as GET, proxy as POST };
