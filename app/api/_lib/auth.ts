import crypto from "crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { getAllowedAdminEmails } from "@/app/lib/adminSecurity";

const COOKIE_NAME = "tg_admin";

export type AdminTokenPayload = {
  adminId: string;
  email: string;
  role: string;
};

export type AdminLoginOtpPayload = AdminTokenPayload & {
  purpose: "admin-login-otp";
};

function getConfiguredOrigins() {
  return [
    process.env.FRONTEND_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.APP_URL,
    ...((process.env.API_CORS_ORIGINS || "").split(",")),
  ]
    .map((value) => value?.trim().replace(/\/$/, ""))
    .filter(Boolean) as string[];
}

function normalizeOrigin(value: string | null) {
  if (!value) return "";
  try {
    return new URL(value).origin.replace(/\/$/, "");
  } catch {
    return value.replace(/\/$/, "");
  }
}

export async function ensureSameOriginRequest() {
  const h = await headers();
  const origin = normalizeOrigin(h.get("origin"));
  const referer = normalizeOrigin(h.get("referer"));
  const host = h.get("x-forwarded-host") || h.get("host") || "";
  const proto = h.get("x-forwarded-proto") || "http";
  const sameHostOrigin = host ? `${proto}://${host}`.replace(/\/$/, "") : "";
  const requestOrigin = origin || referer;

  if (!requestOrigin) return;

  const allowedOrigins = new Set([sameHostOrigin, ...getConfiguredOrigins()].filter(Boolean));
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestOrigin);
  if (!allowedOrigins.has(requestOrigin) && !isLocalhost) {
    throw new Error("Origen no autorizado.");
  }
}

export function isAllowedAdminEmail(email: string) {
  return getAllowedAdminEmails().includes(email.trim().toLowerCase());
}

export function getPasswordResetWindowMinutes() {
  const raw = Number(process.env.ADMIN_PASSWORD_RESET_WINDOW_MINUTES || 15);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 15;
}

export function getPasswordResetExpiry() {
  return new Date(Date.now() + getPasswordResetWindowMinutes() * 60 * 1000);
}

export function createPasswordResetCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashResetCode(code: string) {
  return crypto
    .createHash("sha256")
    .update(`${getJwtSecret()}:${code.trim()}`)
    .digest("hex");
}

export function getJwtSecret() {
  const secret = process.env.ADMIN_JWT_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("ADMIN_JWT_SECRET is required in production environment.");
    }
    return "travelgrin-admin-dev-secret-2026";
  }
  return secret;
}

export function getOtpJwtSecret() {
  const dedicated = process.env.ADMIN_OTP_JWT_SECRET?.trim();
  if (dedicated) return dedicated;
  return crypto
    .createHmac("sha256", getJwtSecret())
    .update("travelgrin:admin-login-otp:v1")
    .digest("hex");
}

export function createAdminLoginOtpToken(payload: AdminTokenPayload) {
  return jwt.sign({ ...payload, purpose: "admin-login-otp" }, getOtpJwtSecret(), {
    algorithm: "HS256",
    expiresIn: "10m",
  });
}

export function verifyAdminLoginOtpToken(token: string): AdminLoginOtpPayload {
  const payload = jwt.verify(token, getOtpJwtSecret(), { algorithms: ["HS256"] });
  if (typeof payload === "string" || payload.purpose !== "admin-login-otp" ||
    typeof payload.adminId !== "string" || !payload.adminId.trim() ||
    typeof payload.email !== "string" || !isAllowedAdminEmail(payload.email) ||
    typeof payload.role !== "string" || !payload.role.trim()) {
    throw new Error("Invalid admin verification token");
  }
  return { adminId: payload.adminId, email: payload.email, role: payload.role, purpose: "admin-login-otp" };
}

function getAdminCookieOptions() {
  const sameSite = process.env.ADMIN_COOKIE_SAME_SITE === "none" ? "none" : "lax";
  const domain = process.env.ADMIN_COOKIE_DOMAIN?.trim();

  return {
    httpOnly: true,
    sameSite,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    path: "/",
    ...(domain ? { domain } : {}),
  } as const;
}

export async function setAdminCookie(payload: AdminTokenPayload) {
  const token = jwt.sign({ ...payload, purpose: "admin-session" }, getJwtSecret(), { algorithm: "HS256", expiresIn: "7d" });
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    ...getAdminCookieOptions(),
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function clearAdminCookie() {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, "", { ...getAdminCookieOptions(), maxAge: 0 });
}

export async function getAdminFromCookie(req?: Request): Promise<AdminTokenPayload | null> {
  let token: string | undefined;

  if (req) {
    const authHeader = req.headers.get("authorization");
    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
      token = authHeader.slice(7).trim();
    }
    if (!token) {
      const cookieHeader = req.headers.get("cookie");
      if (cookieHeader) {
        const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
        if (match) token = match[1];
      }
    }
  }

  if (!token) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(COOKIE_NAME)?.value;
    } catch {
      // cookies() might fail if outside Next.js request context
    }
  }

  if (!token) return null;
  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] });
    if (typeof payload === "string" ||
      payload.purpose !== "admin-session" ||
      payload.kind !== undefined ||
      typeof payload.adminId !== "string" || !payload.adminId.trim() ||
      typeof payload.email !== "string" || !isAllowedAdminEmail(payload.email) ||
      typeof payload.role !== "string" || !payload.role.trim()) {
      return null;
    }
    return { adminId: payload.adminId, email: payload.email, role: payload.role };
  } catch {
    return null;
  }
}

export async function hashPassword(password: string) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

export async function verifyPassword(password: string, passwordHash: string) {
  return bcrypt.compare(password, passwordHash);
}
