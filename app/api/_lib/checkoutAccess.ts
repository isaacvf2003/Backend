import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "@/app/api/_lib/auth";
import { getProviderPortalSession } from "@/app/api/_lib/providerPortal";
import { prisma } from "@/app/lib/prisma";
import type { NextResponse } from "next/server";

const normalizedEmail = (value: unknown) => String(value ?? "").trim().toLowerCase();
const validServiceId = (id: string) => /^[a-zA-Z0-9_-]{1,120}$/.test(id);
const cookieName = (id: string) => "tg_checkout_" + id;
function secret() {
  return createHmac("sha256", getJwtSecret()).update("travelgrin:checkout-access:v1").digest("hex");
}
export function setCheckoutAccess(response: NextResponse, serviceId: string, email: string) {
  if (!validServiceId(serviceId)) throw new Error("INVALID_SERVICE");
  const token = jwt.sign({ purpose: "featured-checkout", serviceId, email: normalizedEmail(email) }, secret(), { algorithm: "HS256", expiresIn: "2h" });
  response.cookies.set(cookieName(serviceId), token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/payments/featured", maxAge: 7200 });
}
export async function verifiedPortalEmail() {
  const session = await getProviderPortalSession().catch(() => null);
  return session?.kind === "provider-portal" ? normalizedEmail(session.email) : "";
}
export async function mayAccessCheckout(req: Request, serviceId: string, email: string) {
  if (!validServiceId(serviceId) || !normalizedEmail(email)) return false;
  const portalEmail = await verifiedPortalEmail();
  if (portalEmail && portalEmail === normalizedEmail(email)) return true;
  const token = (req.headers.get("cookie") || "").split(";").map(v => v.trim()).find(v => v.startsWith(cookieName(serviceId) + "="))?.slice(cookieName(serviceId).length + 1);
  if (!token) return false;
  try {
    const data = jwt.verify(token, secret(), { algorithms: ["HS256"] });
    return typeof data === "object" && data.purpose === "featured-checkout" && data.serviceId === serviceId && data.email === normalizedEmail(email);
  } catch { return false; }
}
// A public form's intermediary checkbox is not an authorization credential.
// For restricted promotions, require a verified portal identity with an already approved intermediary record.
export async function isVerifiedPartner(email: string) {
  const verified = await verifiedPortalEmail();
  if (!verified || verified !== normalizedEmail(email)) return false;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM travel_services
    WHERE LOWER(email) = ${verified} AND "isIntermediario" = TRUE
      AND LOWER(COALESCE(NULLIF("whatStop", ''), status, '')) IN ('aprobado','approved','accepted')
    LIMIT 1
  `;
  return rows.length > 0;
}

export function getAllowedTurnstileHostnames(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromExplicit = (env.TURNSTILE_ALLOWED_HOSTNAMES || "travelgrin.com,www.travelgrin.com")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const fromOrigins = [
    env.FRONTEND_URL,
    env.NEXT_PUBLIC_APP_URL,
    env.NEXT_PUBLIC_SITE_URL,
    env.APP_URL,
    ...String(env.API_CORS_ORIGINS ?? "").split(","),
  ]
    .map((raw) => {
      const value = String(raw ?? "").trim();
      if (!value) return "";
      try {
        return new URL(value).hostname.toLowerCase();
      } catch {
        return value.replace(/^https?:\/\//i, "").split("/")[0].split(":")[0].trim().toLowerCase();
      }
    })
    .filter(Boolean);
  return Array.from(new Set([...fromExplicit, ...fromOrigins]));
}

export type TurnstileCheckResult =
  | { ok: true }
  | { ok: false; reason: "missing_secret" | "missing_token" | "provider_rejected" | "hostname_mismatch" | "network_error" };

let warnedMissingTurnstileSecret = false;

export async function verifySubmissionChallengeDetailed(token: unknown): Promise<TurnstileCheckResult> {
  const key = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!key) {
    if (process.env.TURNSTILE_REQUIRED === "true") {
      console.error("[turnstile] TURNSTILE_SECRET_KEY is missing while TURNSTILE_REQUIRED=true");
      return { ok: false, reason: "missing_secret" };
    }
    if (!warnedMissingTurnstileSecret) {
      warnedMissingTurnstileSecret = true;
      console.warn("[turnstile] TURNSTILE_SECRET_KEY not configured; skipping server-side Turnstile verification");
    }
    return { ok: true };
  }
  if (typeof token !== "string" || !token || token.length > 2048) {
    return { ok: false, reason: "missing_token" };
  }
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: key, response: token }),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
      redirect: "error",
    });
    const result = await response.json();
    if (!response.ok || result.success !== true) {
      console.warn("[turnstile] siteverify rejected", {
        httpStatus: response.status,
        errorCodes: Array.isArray(result?.["error-codes"]) ? result["error-codes"] : [],
      });
      return { ok: false, reason: "provider_rejected" };
    }
    const allowed = getAllowedTurnstileHostnames();
    const hostname = String(result.hostname ?? "").trim().toLowerCase();
    if (process.env.NODE_ENV === "production" && !allowed.includes(hostname)) {
      console.warn("[turnstile] hostname not in allowlist", { hostname, allowedCount: allowed.length });
      return { ok: false, reason: "hostname_mismatch" };
    }
    return { ok: true };
  } catch {
    console.warn("[turnstile] siteverify request failed");
    return { ok: false, reason: "network_error" };
  }
}

export async function verifySubmissionChallenge(token: unknown): Promise<boolean> {
  const result = await verifySubmissionChallengeDetailed(token);
  return result.ok;
}
