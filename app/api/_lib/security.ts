import { NextResponse } from "next/server";
import { headers } from "next/headers";

const INTERNAL_SECRET_HEADER = "x-travelgrin-internal-secret";
const RATE_LIMIT_WINDOW_MS = 60_000;

type RateLimitBucket = {
  count: number;
  resetAt: number;
};

const rateLimitStore = globalThis as typeof globalThis & {
  __travelgrinRateLimits?: Map<string, RateLimitBucket>;
};

function getStore() {
  if (!rateLimitStore.__travelgrinRateLimits) {
    rateLimitStore.__travelgrinRateLimits = new Map();
  }
  return rateLimitStore.__travelgrinRateLimits;
}

export function getInternalSecretHeaderName() {
  return INTERNAL_SECRET_HEADER;
}

export function getRequiredSecret(name: string, fallback = "") {
  const value = String(process.env[name] ?? "").trim();
  if (value) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${name} is required in production.`);
  }
  return fallback;
}

export function isValidInternalRequest(req: Request) {
  const secret = String(process.env.FRONTEND_BACKEND_SHARED_SECRET ?? "").trim();
  if (!secret) return process.env.NODE_ENV !== "production";
  return String(req.headers.get(INTERNAL_SECRET_HEADER) ?? "") === secret;
}

export function requireInternalRequest(req: Request) {
  try {
    if (isValidInternalRequest(req)) return null;
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Security configuration error" },
      { status: 500 },
    );
  }
}

function normalizeOrigin(value: string | null) {
  if (!value) return "";
  try {
    return new URL(value).origin.replace(/\/$/, "");
  } catch {
    return value.replace(/\/$/, "");
  }
}

function configuredOrigins() {
  return [
    process.env.FRONTEND_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.APP_URL,
    ...String(process.env.API_CORS_ORIGINS ?? "").split(","),
  ]
    .map((value) => value?.trim().replace(/\/$/, ""))
    .filter(Boolean) as string[];
}

export async function ensureSameOriginOrInternal(req: Request) {
  if (isValidInternalRequest(req)) return;

  const h = await headers();
  const requestOrigin = normalizeOrigin(req.headers.get("origin") || h.get("referer"));
  if (!requestOrigin) return;

  const host = h.get("x-forwarded-host") || h.get("host") || "";
  const proto = h.get("x-forwarded-proto") || "https";
  const sameHostOrigin = host ? `${proto}://${host}`.replace(/\/$/, "") : "";
  const allowed = new Set([sameHostOrigin, ...configuredOrigins()].filter(Boolean));
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestOrigin);
  if (!allowed.has(requestOrigin) && !isLocalhost) {
    throw new Error("Origen no autorizado.");
  }
}

export function getClientIp(req: Request) {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

export function rateLimit(req: Request, key: string, limit: number, windowMs = RATE_LIMIT_WINDOW_MS) {
  const now = Date.now();
  const store = getStore();
  const bucketKey = `${key}:${getClientIp(req)}`;
  const current = store.get(bucketKey);
  if (!current || current.resetAt <= now) {
    store.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return null;
  }
  current.count += 1;
  if (current.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return NextResponse.json(
      { ok: false, error: "Demasiados intentos. Proba nuevamente en unos segundos." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }
  return null;
}

export function rejectLargeRequest(req: Request, maxBytes: number) {
  const rawLength = req.headers.get("content-length");
  if (!rawLength) return null;
  const length = Number(rawLength);
  if (Number.isFinite(length) && length > maxBytes) {
    return NextResponse.json(
      { ok: false, error: "El contenido enviado es demasiado grande." },
      { status: 413 },
    );
  }
  return null;
}

export function isValidEmail(value: unknown) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? "").trim());
}
