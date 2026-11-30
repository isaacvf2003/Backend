import { NextResponse } from "next/server";
import { headers } from "next/headers";
import dns from "node:dns/promises";
import net from "node:net";

const INTERNAL_SECRET_HEADER = "x-travelgrin-internal-secret";
const RATE_LIMIT_WINDOW_MS = 60_000;

type RateLimitBucket = {
  count: number;
  resetAt: number;
};

const rateLimitStore = globalThis as typeof globalThis & {
  __travelgrinRateLimits?: Map<string, RateLimitBucket>;
};

const OBVIOUS_BOT_USER_AGENT =
  /bot|spider|crawler|curl|wget|python|aiohttp|httpclient|node-fetch|axios|postmanruntime|insomnia/i;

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

export function isPrivateIpAddress(ipRaw: string): boolean {
  const ip = String(ipRaw ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses in both dotted (::ffff:127.0.0.1) and hex (::ffff:7f00:1) forms
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (net.isIP(mapped) === 4) return isPrivateIpAddress(mapped);
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateIpAddress(v4);
    }
    return true;
  }

  const ipv4Match = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const o1 = parseInt(ipv4Match[1], 10);
    const o2 = parseInt(ipv4Match[2], 10);
    if (o1 === 0 || o1 === 10 || o1 === 127) return true;
    if (o1 === 100 && o2 >= 64 && o2 <= 127) return true; // CGNAT 100.64.0.0/10
    if (o1 === 169 && o2 === 254) return true; // Link-local / Cloud metadata
    if (o1 === 172 && o2 >= 16 && o2 <= 31) return true;
    if (o1 === 192 && o2 === 168) return true;
    if (o1 === 192 && o2 === 0) return true;
    if (o1 === 198 && (o2 === 18 || o2 === 19)) return true;
    if (o1 >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIP(ip) === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb") || ip.startsWith("ff")) {
      return true;
    }
    return false;
  }

  return false;
}

export function isSafePublicUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

    // Check localhost, metadata, internal TLDs and loopbacks
    if (
      !hostname ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname === "169.254.169.254" ||
      hostname === "metadata.google.internal" ||
      hostname === "metadata" ||
      hostname === "instance-data" ||
      hostname === "0.0.0.0"
    ) {
      return false;
    }

    if (net.isIP(hostname) !== 0 && isPrivateIpAddress(hostname)) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export async function validateSafePublicUrlWithDns(urlString: string): Promise<URL | null> {
  if (!isSafePublicUrl(urlString)) return null;
  try {
    const parsed = new URL(urlString);
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (net.isIP(hostname) !== 0) {
      return isPrivateIpAddress(hostname) ? null : parsed;
    }
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) return null;
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function safeFetchExternalUrl(
  rawUrl: string,
  opts: RequestInit = {},
  timeoutMs = 5000,
  maxRedirects = 4,
): Promise<Response> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validated = await validateSafePublicUrlWithDns(currentUrl);
    if (!validated) {
      throw new Error("URL bloqueada por política de seguridad (SSRF / dirección interna no permitida).");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(validated.toString(), {
        ...opts,
        redirect: "manual",
        signal: opts.signal ?? controller.signal,
      });
      clearTimeout(timer);
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location || hop === maxRedirects) {
          throw new Error("Demasiadas redirecciones o redirección inválida.");
        }
        currentUrl = new URL(location, validated).toString();
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }
  throw new Error("No se pudo completar la solicitud externa de forma segura.");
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

function getSharedRateLimitConfig() {
  const baseUrl = String(
    process.env.KV_REST_API_URL ??
      process.env.UPSTASH_REDIS_REST_URL ??
      "",
  ).trim().replace(/\/$/, "");
  const token = String(
    process.env.KV_REST_API_TOKEN ??
      process.env.UPSTASH_REDIS_REST_TOKEN ??
      "",
  ).trim();
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

async function incrementSharedRateLimit(bucketKey: string, windowMs: number) {
  const config = getSharedRateLimitConfig();
  if (!config) return null;

  const headers = { Authorization: `Bearer ${config.token}` };
  const key = encodeURIComponent(bucketKey);

  const countResponse = await fetch(`${config.baseUrl}/incr/${key}`, {
    method: "POST",
    headers,
    cache: "no-store",
  });
  if (!countResponse.ok) {
    throw new Error(`Shared rate limit INCR failed with status ${countResponse.status}.`);
  }

  const countPayload = await countResponse.json().catch(() => ({}));
  const count = Number(countPayload?.result ?? 0);
  if (!Number.isFinite(count) || count <= 0) {
    throw new Error("Shared rate limit returned an invalid counter.");
  }

  if (count === 1) {
    await fetch(`${config.baseUrl}/pexpire/${key}/${Math.max(1000, Math.trunc(windowMs))}`, {
      method: "POST",
      headers,
      cache: "no-store",
    }).catch(() => null);
  }

  return count;
}

export async function rateLimitShared(req: Request, key: string, limit: number, windowMs = RATE_LIMIT_WINDOW_MS) {
  const bucketKey = `${key}:${getClientIp(req)}`;
  try {
    const count = await incrementSharedRateLimit(bucketKey, windowMs);
    if (count === null) {
      return rateLimit(req, key, limit, windowMs);
    }
    if (count > limit) {
      const retryAfter = Math.max(1, Math.ceil(windowMs / 1000));
      return NextResponse.json(
        { ok: false, error: "Demasiados intentos. Proba nuevamente en unos segundos." },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      );
    }
    return null;
  } catch {
    return rateLimit(req, key, limit, windowMs);
  }
}

export async function rateLimitSharedGlobal(key: string, limit: number, windowMs = RATE_LIMIT_WINDOW_MS) {
  const bucketKey = `global:${key}`;
  try {
    const count = await incrementSharedRateLimit(bucketKey, windowMs);
    if (count !== null) {
      if (count > limit) {
        const retryAfter = Math.max(1, Math.ceil(windowMs / 1000));
        return NextResponse.json(
          { ok: false, error: "Demasiadas solicitudes en este momento. Proba nuevamente en unos segundos." },
          { status: 429, headers: { "Retry-After": String(retryAfter) } },
        );
      }
      return null;
    }
  } catch {
    // Fallback to in-memory counter below
  }

  const now = Date.now();
  const store = getStore();
  const current = store.get(bucketKey);
  if (!current || current.resetAt <= now) {
    store.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return null;
  }
  current.count += 1;
  if (current.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return NextResponse.json(
      { ok: false, error: "Demasiadas solicitudes en este momento. Proba nuevamente en unos segundos." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }
  return null;
}

const concurrencyStore = globalThis as typeof globalThis & {
  __travelgrinConcurrency?: Map<string, number>;
};

function getConcurrencyMap() {
  if (!concurrencyStore.__travelgrinConcurrency) {
    concurrencyStore.__travelgrinConcurrency = new Map();
  }
  return concurrencyStore.__travelgrinConcurrency;
}

export async function withConcurrencyLimit<T>(
  key: string,
  maxConcurrent: number,
  fn: () => Promise<T>,
): Promise<{ acquired: true; value: T } | { acquired: false }> {
  const map = getConcurrencyMap();
  const active = map.get(key) ?? 0;
  if (active >= maxConcurrent) {
    return { acquired: false };
  }
  map.set(key, active + 1);
  try {
    const value = await fn();
    return { acquired: true, value };
  } finally {
    const remaining = (map.get(key) ?? 1) - 1;
    if (remaining <= 0) map.delete(key);
    else map.set(key, remaining);
  }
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

function readRecordValue(record: Record<string, unknown>, key: string) {
  return record[key];
}

export function rejectBotSubmission(
  req: Request,
  body: unknown,
  options?: {
    honeypotKey?: string;
    startedAtKey?: string;
    minElapsedMs?: number;
    maxElapsedMs?: number;
  },
) {
  const userAgent = String(req.headers.get("user-agent") ?? "").trim();
  if (!userAgent || OBVIOUS_BOT_USER_AGENT.test(userAgent)) {
    return NextResponse.json(
      { ok: false, error: "No se pudo validar el envio." },
      { status: 403 },
    );
  }

  const payload = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (!payload) return null;

  const honeypotKey = options?.honeypotKey ?? "website2";
  const startedAtKey = options?.startedAtKey ?? "formStartedAt";
  const minElapsedMs = options?.minElapsedMs ?? 1500;
  const maxElapsedMs = options?.maxElapsedMs ?? 12 * 60 * 60 * 1000;

  const honeypotValue = String(readRecordValue(payload, honeypotKey) ?? "").trim();
  if (honeypotValue) {
    return NextResponse.json(
      { ok: false, error: "No se pudo validar el envio." },
      { status: 400 },
    );
  }

  const startedAtRaw = readRecordValue(payload, startedAtKey);
  const startedAt =
    typeof startedAtRaw === "number"
      ? startedAtRaw
      : typeof startedAtRaw === "string" && startedAtRaw.trim()
        ? Number(startedAtRaw)
        : NaN;

  if (!Number.isFinite(startedAt)) {
    return NextResponse.json(
      { ok: false, error: "No se pudo validar el envio." },
      { status: 400 },
    );
  }

  const elapsed = Date.now() - startedAt;
  if (elapsed < minElapsedMs) {
    return NextResponse.json(
      { ok: false, error: "Espera unos segundos y volve a intentarlo." },
      { status: 429 },
    );
  }
  if (elapsed > maxElapsedMs) {
    return NextResponse.json(
      { ok: false, error: "La sesion del formulario vencio. Volve a enviarlo." },
      { status: 400 },
    );
  }

  return null;
}
