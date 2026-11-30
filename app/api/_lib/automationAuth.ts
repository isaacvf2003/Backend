import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";

const MIN_TOKEN_LENGTH = 32;
const DEFAULT_AUTOMATION_RPM = 45;
const RATE_WINDOW_MS = 60_000;

type RateBucket = {
  count: number;
  resetAt: number;
};

const globalRateStore = globalThis as typeof globalThis & {
  __tgnAutomationRateBucket?: RateBucket;
};

// Exact strict allowlist for TGN_AUTOMATION_TOKEN.
// DELETE and all other admin endpoints (users, filters, reports, settings, promo-codes) are HARD BLOCKED.
const ALLOWED_AUTOMATION_ROUTES: ReadonlyArray<{ method: string; path: string }> = [
  { method: "GET", path: "/api/admin/publications" },
  { method: "POST", path: "/api/admin/publications" },
  { method: "PUT", path: "/api/admin/publications" },
  { method: "PATCH", path: "/api/admin/publications" },
  { method: "POST", path: "/api/admin/translate-i18n" },
  { method: "POST", path: "/api/admin/ai-scrape-publications" },
  { method: "POST", path: "/api/admin/ai-refine-field" },
  { method: "GET", path: "/api/admin/scraper-settings" },
  { method: "PUT", path: "/api/admin/scraper-settings" },
  { method: "POST", path: "/api/uploads/cloudinary-remote" },
  { method: "POST", path: "/api/uploads/cloudinary-signature" },
  { method: "GET", path: "/api/categories" },
];

export type AutomationAuthResult =
  | { kind: "none" }
  | {
      kind: "authorized";
      actor: { adminId: string; email: string; role: string; isAutomation: true };
      method: string;
      pathname: string;
      publicationId: string | null;
    }
  | { kind: "error"; response: NextResponse };

function sha256Buffer(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

export function isAutomationRouteAllowed(method: string, pathname: string): boolean {
  const m = String(method || "").toUpperCase();
  if (m === "DELETE") return false;
  const cleanPath = String(pathname || "").replace(/\/+$/, "");
  return ALLOWED_AUTOMATION_ROUTES.some((rule) => rule.method === m && rule.path === cleanPath);
}

export function extractBearerToken(req?: Request): string {
  if (!req) return "";
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

export function verifyAutomationTokenSecret(presentedToken: string): boolean {
  const configured = String(process.env.TGN_AUTOMATION_TOKEN ?? "").trim();
  if (!configured || configured.length < MIN_TOKEN_LENGTH) return false;
  if (!presentedToken || presentedToken.length < MIN_TOKEN_LENGTH) return false;
  const a = sha256Buffer(configured);
  const b = sha256Buffer(presentedToken);
  return crypto.timingSafeEqual(a, b);
}

function checkAutomationRateLimit(): { allowed: boolean; retryAfterSec: number } {
  const rawMax = Number(process.env.TGN_AUTOMATION_RPM || DEFAULT_AUTOMATION_RPM);
  const maxPerMinute = Number.isFinite(rawMax) && rawMax > 0 ? Math.min(300, Math.floor(rawMax)) : DEFAULT_AUTOMATION_RPM;
  const now = Date.now();
  const bucket = globalRateStore.__tgnAutomationRateBucket;
  if (!bucket || bucket.resetAt <= now) {
    globalRateStore.__tgnAutomationRateBucket = { count: 1, resetAt: now + RATE_WINDOW_MS };
    return { allowed: true, retryAfterSec: 0 };
  }
  if (bucket.count >= maxPerMinute) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

let auditTablePromise: Promise<void> | null = null;

async function ensureAuditTable() {
  if (!auditTablePromise) {
    auditTablePromise = prisma
      .$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS automation_audit_logs (
          id TEXT PRIMARY KEY,
          method TEXT NOT NULL,
          endpoint TEXT NOT NULL,
          publication_id TEXT,
          status_code INTEGER NOT NULL DEFAULT 200,
          details JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      .then(() => undefined)
      .catch(() => {
        auditTablePromise = null;
      });
  }
  await auditTablePromise;
}

export async function logAutomationAction(entry: {
  method: string;
  endpoint: string;
  publicationId?: string | null;
  statusCode?: number;
  details?: Record<string, unknown>;
}) {
  try {
    await ensureAuditTable();
    const id = `aut_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
    const detailsJson = JSON.stringify(entry.details ?? {});
    await prisma.$executeRaw`
      INSERT INTO automation_audit_logs (id, method, endpoint, publication_id, status_code, details, created_at)
      VALUES (
        ${id},
        ${entry.method.toUpperCase()},
        ${entry.endpoint},
        ${entry.publicationId ?? null},
        ${entry.statusCode ?? 200},
        CAST(${detailsJson} AS jsonb),
        NOW()
      )
    `;
  } catch (err) {
    console.warn("[automation-audit] Failed to persist audit entry:", err instanceof Error ? err.message : err);
  }
}

export async function authenticateAutomationRequest(req?: Request): Promise<AutomationAuthResult> {
  if (!req) return { kind: "none" };
  const presented = extractBearerToken(req);
  if (!presented) return { kind: "none" };

  if (!verifyAutomationTokenSecret(presented)) {
    return {
      kind: "error",
      response: NextResponse.json({ ok: false, error: "Invalid automation token" }, { status: 401 }),
    };
  }

  let pathname = "";
  let publicationId: string | null = null;
  try {
    const parsed = new URL(req.url);
    pathname = parsed.pathname;
    publicationId = parsed.searchParams.get("id");
  } catch {
    pathname = "";
  }
  const method = req.method.toUpperCase();

  if (!isAutomationRouteAllowed(method, pathname)) {
    void logAutomationAction({
      method,
      endpoint: pathname || "unknown",
      publicationId,
      statusCode: 403,
      details: { blocked: true, reason: "endpoint_or_method_not_allowed" },
    });
    return {
      kind: "error",
      response: NextResponse.json(
        { ok: false, error: "Forbidden: automation token does not have permission for this endpoint or method." },
        { status: 403 },
      ),
    };
  }

  const rate = checkAutomationRateLimit();
  if (!rate.allowed) {
    return {
      kind: "error",
      response: NextResponse.json(
        { ok: false, error: "Rate limit exceeded for automation token." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
      ),
    };
  }

  void logAutomationAction({
    method,
    endpoint: pathname,
    publicationId,
    statusCode: 200,
    details: { source: "TGN_AUTOMATION_TOKEN" },
  });

  return {
    kind: "authorized",
    actor: {
      adminId: "automation-token",
      email: "automation@travelgrin.internal",
      role: "automation",
      isAutomation: true,
    },
    method,
    pathname,
    publicationId,
  };
}

