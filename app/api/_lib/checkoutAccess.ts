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

export async function verifySubmissionChallenge(token: unknown): Promise<boolean> {
  const key = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!key) return process.env.NODE_ENV !== "production";
  if (typeof token !== "string" || !token || token.length > 2048) return false;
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
    const allowed = (process.env.TURNSTILE_ALLOWED_HOSTNAMES || "travelgrin.com,www.travelgrin.com").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    return response.ok && result.success === true &&
      (process.env.NODE_ENV !== "production" || allowed.includes(String(result.hostname ?? "").toLowerCase()));
  } catch { return false; }
}
