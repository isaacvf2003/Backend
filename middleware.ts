import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";

const ADMIN_COOKIE_NAME = "tg_admin";
const PROVIDER_PORTAL_COOKIE_NAME = "tg_provider_portal";
const PUBLIC_ADMIN_PATHS = new Set([
  "/api/admin/auth/login",
  "/api/admin/auth/logout",
  "/api/admin/auth/request-reset",
  "/api/admin/auth/reset-password",
]);
const PUBLIC_PROVIDER_PORTAL_PATHS = new Set([
  "/api/provider-portal/request-access",
  "/api/provider-portal/verify",
  "/api/provider-portal/logout",
]);

function getAdminJwtSecret() {
  const secret = process.env.ADMIN_JWT_SECRET || "travelgrin-admin-dev-secret-2026";
  return new TextEncoder().encode(secret);
}

function getProviderPortalJwtSecret() {
  const secret =
    process.env.PROVIDER_PORTAL_JWT_SECRET?.trim() ||
    process.env.ADMIN_JWT_SECRET ||
    "travelgrin-provider-portal-2026";
  return new TextEncoder().encode(secret);
}

async function hasValidAdminSession(req: NextRequest) {
  const token = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (!token) return false;

  try {
    await jwtVerify(token, getAdminJwtSecret());
    return true;
  } catch {
    return false;
  }
}

async function hasValidProviderPortalSession(req: NextRequest) {
  const token = req.cookies.get(PROVIDER_PORTAL_COOKIE_NAME)?.value;
  if (!token) return false;

  try {
    const { payload } = await jwtVerify(token, getProviderPortalJwtSecret());
    return payload?.kind === "provider-portal" && typeof payload?.email === "string" && payload.email.length > 0;
  } catch {
    return false;
  }
}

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
  if (configuredOrigins.includes("*") || configuredOrigins.includes(requestOrigin) || isLocalhost) {
    return requestOrigin;
  }

  return null;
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
  return response;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApiRequest = pathname.startsWith("/api/");
  const isAdminApiRequest = pathname.startsWith("/api/admin/");
  const isProviderPortalApiRequest = pathname.startsWith("/api/provider-portal/");

  if (isApiRequest && req.method === "OPTIONS") {
    return withCors(req, new NextResponse(null, { status: 204 }));
  }

  if (isAdminApiRequest && !PUBLIC_ADMIN_PATHS.has(pathname)) {
    const hasSession = await hasValidAdminSession(req);
    if (!hasSession) {
      return withCors(req, NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }));
    }
    return withCors(req, NextResponse.next());
  }

  if (isProviderPortalApiRequest && !PUBLIC_PROVIDER_PORTAL_PATHS.has(pathname)) {
    const hasSession = await hasValidProviderPortalSession(req);
    if (!hasSession) {
      return withCors(req, NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }));
    }
    return withCors(req, NextResponse.next());
  }

  if (isApiRequest) {
    return withCors(req, NextResponse.next());
  }

  if (process.env.DEPLOY_TARGET === "backend") {
    return NextResponse.json(
      { ok: false, error: "Backend deployment: use /api/* endpoints." },
      { status: 404 },
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
