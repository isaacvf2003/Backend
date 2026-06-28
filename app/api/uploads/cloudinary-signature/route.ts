import crypto from "crypto";
import { NextResponse } from "next/server";
import { rateLimit, rejectLargeRequest } from "@/app/api/_lib/security";

export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function corsHeaders(req: Request) {
  const origin = req.headers.get("origin") || "";
  const allowed = [
    process.env.FRONTEND_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
  ]
    .map((value) => value?.trim().replace(/\/$/, ""))
    .filter(Boolean) as string[];
  const normalizedOrigin = origin.replace(/\/$/, "");
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin);
  const allowOrigin = allowed.includes(normalizedOrigin) || (process.env.NODE_ENV !== "production" && isLocalhost)
    ? origin
    : "";

  return {
    ...(allowOrigin ? { "Access-Control-Allow-Origin": allowOrigin } : {}),
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function json(req: Request, body: unknown, init?: ResponseInit) {
  return NextResponse.json(body, { ...init, headers: { ...corsHeaders(req), ...(init?.headers ?? {}) } });
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

function sanitizeFolderSegment(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, "-")
    .replace(/\/+$/g, "")
    .replace(/^\/+/, "")
    .slice(0, 80);
}

function signCloudinaryParams(params: Record<string, string>, apiSecret: string) {
  const payload = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");

  return crypto.createHash("sha1").update(`${payload}${apiSecret}`).digest("hex");
}

export async function POST(req: Request) {
  const tooLarge = rejectLargeRequest(req, 16 * 1024);
  if (tooLarge) return tooLarge;
  const limited = rateLimit(req, "cloudinary-signature", 30, 10 * 60 * 1000);
  if (limited) return limited;
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  const rootFolder = sanitizeFolderSegment(process.env.CLOUDINARY_UPLOAD_FOLDER || "travelgrin");

  if (!cloudName || !apiKey || !apiSecret) {
    return json(
      req,
      { ok: false, error: "Cloudinary no está configurado en el backend." },
      { status: 501 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const contentType = String(body.contentType ?? "").toLowerCase();
  const size = Number(body.size ?? 0);
  const section = sanitizeFolderSegment(body.folder || "uploads") || "uploads";

  if (!contentType.startsWith("image/")) {
    return json(req, { ok: false, error: "Solo se pueden subir imágenes." }, { status: 400 });
  }

  if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
    return json(
      req,
      { ok: false, error: "La imagen original debe pesar 10 MB o menos." },
      { status: 400 }
    );
  }

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const folder = `${rootFolder}/${section}`.replace(/\/+/g, "/");
  const paramsToSign = { folder, timestamp };
  const signature = signCloudinaryParams(paramsToSign, apiSecret);

  return json(req, {
    ok: true,
    cloudName,
    apiKey,
    folder,
    timestamp,
    signature,
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
  });
}
