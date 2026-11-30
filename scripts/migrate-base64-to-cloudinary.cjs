#!/usr/bin/env node
/**
 * Migrate legacy base64 data:image/... strings stored in Publication rows (images + fields JSON)
 * to Cloudinary WebP URLs.
 *
 * Usage:
 *   node scripts/migrate-base64-to-cloudinary.cjs           # Dry-run (default, no DB or Cloudinary writes)
 *   node scripts/migrate-base64-to-cloudinary.cjs --apply   # Upload to Cloudinary and update PostgreSQL
 *   node scripts/migrate-base64-to-cloudinary.cjs --apply --limit=10
 */
const crypto = require("crypto");
const { PrismaClient } = require("@prisma/client");

const DATA_IMAGE_RE = /^data:(image\/(?:png|jpe?g|webp|gif|avif));base64,([a-z0-9+/=\r\n]+)$/i;

function signParams(params, apiSecret) {
  const payload = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return crypto.createHash("sha1").update(`${payload}${apiSecret}`).digest("hex");
}

function toWebpUrl(url) {
  if (!/^https:\/\/res\.cloudinary\.com\//i.test(url) || url.includes("/upload/f_webp")) return url;
  return url.replace("/upload/", "/upload/f_webp,q_auto/");
}

async function uploadDataUri(dataUri, folder, cfg) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signParams({ folder, timestamp }, cfg.apiSecret);
  const form = new FormData();
  form.append("file", dataUri);
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", timestamp);
  form.append("signature", signature);
  form.append("folder", folder);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(25_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.secure_url) {
    throw new Error(data?.error?.message || `Cloudinary upload failed (${res.status})`);
  }
  return toWebpUrl(data.secure_url);
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const limitArg = args.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Math.max(1, Number(limitArg.split("=")[1]) || 0) : 0;

  const cfg = {
    cloudName: String(process.env.CLOUDINARY_CLOUD_NAME || "").trim(),
    apiKey: String(process.env.CLOUDINARY_API_KEY || "").trim(),
    apiSecret: String(process.env.CLOUDINARY_API_SECRET || "").trim(),
    rootFolder: String(process.env.CLOUDINARY_UPLOAD_FOLDER || "travelgrin").replace(/^\/+|\/+$/g, ""),
  };

  if (apply && (!cfg.cloudName || !cfg.apiKey || !cfg.apiSecret)) {
    console.error("Missing CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, or CLOUDINARY_API_SECRET.");
    process.exit(1);
  }

  const prisma = new PrismaClient();
  const uploadedCache = new Map();
  let scanned = 0;
  let affected = 0;
  let totalImagesFound = 0;
  let totalBytesSaved = 0;

  try {
    const publications = await prisma.publication.findMany({
      select: { id: true, title: true, images: true, fields: true },
      orderBy: { updatedAt: "desc" },
      ...(limit ? { take: limit } : {}),
    });

    for (const pub of publications) {
      scanned++;
      let pubFound = 0;

      async function transform(value) {
        if (typeof value === "string" && DATA_IMAGE_RE.test(value)) {
          pubFound++;
          totalImagesFound++;
          totalBytesSaved += value.length;
          if (!apply) return value;
          const hash = crypto.createHash("sha256").update(value).digest("hex");
          if (uploadedCache.has(hash)) return uploadedCache.get(hash);
          const url = await uploadDataUri(value, `${cfg.rootFolder}/migrated/${pub.id}`, cfg);
          uploadedCache.set(hash, url);
          return url;
        }
        if (Array.isArray(value)) {
          const next = [];
          for (const entry of value) next.push(await transform(entry));
          return next;
        }
        if (value && typeof value === "object") {
          const out = {};
          for (const [k, v] of Object.entries(value)) {
            out[k] = await transform(v);
          }
          return out;
        }
        return value;
      }

      const nextImages = await transform(pub.images);
      const nextFields = await transform(pub.fields);

      if (pubFound > 0) {
        affected++;
        console.log(`[${apply ? "MIGRATED" : "DRY-RUN"}] ${pub.id} (${pub.title}): ${pubFound} base64 image(s)`);
        if (apply) {
          await prisma.publication.update({
            where: { id: pub.id },
            data: { images: nextImages, fields: nextFields },
          });
        }
      }
    }

    console.log(
      `Done (${apply ? "APPLY" : "DRY-RUN"}): scanned=${scanned}, affected=${affected}, base64Images=${totalImagesFound}, approxPayloadKB=${Math.round(totalBytesSaved / 1024)}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

