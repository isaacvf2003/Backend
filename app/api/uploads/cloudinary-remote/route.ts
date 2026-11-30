import { validateSafeExternalUrl } from "@/app/lib/smartSearchScraping";
import crypto from "crypto";
import { NextResponse } from "next/server";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

export const runtime = "nodejs";

const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024;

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
  const allowOrigin = allowed.includes(normalizedOrigin) ? origin : allowed[0] || origin;

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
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

function applyCloudinaryWebpTransform(url: string) {
  if (!/^https:\/\/res\.cloudinary\.com\//i.test(url) || url.includes("/upload/f_webp")) return url;
  return url.replace("/upload/", "/upload/f_webp,q_auto/");
}

export async function POST(req: Request) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;
  if (!guard.isAutomation) {
    await ensureSameOriginRequest();
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  const rootFolder = sanitizeFolderSegment(process.env.CLOUDINARY_UPLOAD_FOLDER || "travelgrin");

  if (!cloudName || !apiKey || !apiSecret) {
    return json(req, { ok: false, error: "Cloudinary no está configurado en el backend." }, { status: 501 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const imageUrl = String(body.imageUrl ?? "").trim();
  const section = sanitizeFolderSegment(body.folder || "remote") || "remote";

  if (!/^https?:\/\//i.test(imageUrl)) {
    return json(req, { ok: false, error: "La URL de imagen debe empezar con http:// o https://." }, { status: 400 });
  }

  const safeUrl = await validateSafeExternalUrl(imageUrl);
  if (!safeUrl) return json(req, { ok: false, error: "URL remota no permitida." }, { status: 400 });
  const head = await fetch(safeUrl, { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!head?.ok) return json(req, { ok: false, error: "No se pudo verificar la imagen remota. Usá la URL directa de la imagen." }, { status: 400 });
  const contentLength = Number(head?.headers.get("content-length") ?? 0);
  const contentType = String(head?.headers.get("content-type") ?? "").toLowerCase();
  if (contentLength > MAX_REMOTE_IMAGE_BYTES) {
    return json(req, { ok: false, error: "La imagen remota debe pesar 10 MB o menos." }, { status: 400 });
  }
  if (contentType && !contentType.startsWith("image/")) {
    return json(req, { ok: false, error: "La URL remota debe apuntar a una imagen." }, { status: 400 });
  }

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const folder = `${rootFolder}/${section}`.replace(/\/+/g, "/");
  const paramsToSign = { folder, timestamp };
  const signature = signCloudinaryParams(paramsToSign, apiSecret);

  const form = new FormData();
  form.append("file", imageUrl);
  form.append("api_key", apiKey);
  form.append("timestamp", timestamp);
  form.append("signature", signature);
  form.append("folder", folder);

  const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: "POST",
    body: form,
  });
  const uploadData = (await uploadRes.json().catch(() => ({}))) as {
    secure_url?: string;
    public_id?: string;
    width?: number;
    height?: number;
    bytes?: number;
    format?: string;
    error?: { message?: string };
  };

  if (!uploadRes.ok || uploadData.error || !uploadData.secure_url) {
    return json(
      req,
      { ok: false, error: uploadData.error?.message || "No se pudo optimizar la imagen remota." },
      { status: 400 },
    );
  }

  return json(req, {
    ok: true,
    url: applyCloudinaryWebpTransform(uploadData.secure_url),
    secure_url: uploadData.secure_url,
    rawUrl: uploadData.secure_url,
    publicId: uploadData.public_id ?? "",
    public_id: uploadData.public_id ?? "",
    width: uploadData.width ?? null,
    height: uploadData.height ?? null,
    bytes: uploadData.bytes ?? null,
    format: uploadData.format ?? null,
  });
}
