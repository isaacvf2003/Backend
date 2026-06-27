import { NextRequest, NextResponse } from "next/server";

function parseOrigins(value?: string) {
  return (value || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

function getAllowedCorsOrigin(req: NextRequest) {
  const requestOrigin = req.headers.get("origin")?.replace(/\/$/, "");
  if (!requestOrigin) return null;

  const configuredOrigins = parseOrigins(
    process.env.API_CORS_ORIGINS || process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL,
  );

  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestOrigin);
  const allowWildcard = process.env.NODE_ENV !== "production" && configuredOrigins.includes("*");
  if (allowWildcard || configuredOrigins.includes(requestOrigin) || (process.env.NODE_ENV !== "production" && isLocalhost)) {
    return requestOrigin;
  }

  return null;
}

function addSecurityHeaders(response: NextResponse) {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  );
  return response;
}

function withCors(req: NextRequest, response: NextResponse) {
  const allowedOrigin = getAllowedCorsOrigin(req);
  if (!allowedOrigin) return response;

  response.headers.set("Access-Control-Allow-Origin", allowedOrigin);
  response.headers.set("Access-Control-Allow-Credentials", "true");
  response.headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  response.headers.set(
    "Access-Control-Allow-Headers",
    req.headers.get("access-control-request-headers") || "Content-Type, Authorization",
  );
  response.headers.append("Vary", "Origin");
  return addSecurityHeaders(response);
}

function hasInternalSecret(req: NextRequest) {
  const secret = String(process.env.FRONTEND_BACKEND_SHARED_SECRET ?? "").trim();
  if (!secret) return process.env.NODE_ENV !== "production";
  return String(req.headers.get("x-travelgrin-internal-secret") ?? "") === secret;
}

function requiresInternalSecret(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method.toUpperCase();
  if (pathname.startsWith("/api/admin/")) return true;
  if (pathname === "/api/travel-services" && ["GET", "PUT", "DELETE"].includes(method)) return true;
  if (pathname === "/api/reports" && method === "GET") return true;
  if (pathname === "/api/categories" && method !== "GET") return true;
  if (pathname.startsWith("/api/payments/featured/")) return true;
  if (pathname.startsWith("/api/payments/checkout")) return true;
  if (pathname.startsWith("/api/provider-portal/") && !pathname.startsWith("/api/provider-portal/verify")) return true;
  return false;
}

function sensitiveCacheControl(pathname: string) {
  return (
    pathname.startsWith("/api/admin/") ||
    pathname.startsWith("/api/provider-portal/") ||
    pathname.startsWith("/api/payments/") ||
    pathname === "/api/travel-services" ||
    pathname === "/api/reports"
  );
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApiRequest = pathname.startsWith("/api/");

  if (isApiRequest && req.method === "OPTIONS") {
    return withCors(req, new NextResponse(null, { status: 204 }));
  }

  if (isApiRequest && requiresInternalSecret(req) && !hasInternalSecret(req)) {
    return withCors(
      req,
      NextResponse.json(
        {
          ok: false,
          error: process.env.FRONTEND_BACKEND_SHARED_SECRET
            ? "Unauthorized"
            : "FRONTEND_BACKEND_SHARED_SECRET is required in production.",
        },
        { status: process.env.FRONTEND_BACKEND_SHARED_SECRET ? 401 : 500 },
      ),
    );
  }

  if (isApiRequest) {
    const response = withCors(req, NextResponse.next());
    if (sensitiveCacheControl(pathname)) {
      response.headers.set("Cache-Control", "no-store");
    }
    return response;
  }

  if (process.env.DEPLOY_TARGET === "backend") {
    return addSecurityHeaders(NextResponse.json(
      { ok: false, error: "Backend deployment: use /api/* endpoints." },
      { status: 404 },
    ));
  }

  return addSecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
