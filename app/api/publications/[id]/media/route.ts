import { prisma } from "@/app/lib/prisma";
import { isPublicPublication, publicPublication } from "@/app/lib/publicPublication";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let path: unknown;
  try { path = JSON.parse(new URL(req.url).searchParams.get("path") || "null"); } catch { return new Response(null, { status: 400 }); }
  if (!Array.isArray(path) || !path.length || path.length > 12 || path.some(k =>
    !(typeof k === "string" || (Number.isInteger(k) && k >= 0)) || ["__proto__", "prototype", "constructor"].includes(String(k)))) {
    return new Response(null, { status: 400 });
  }
  const item = await prisma.publication.findUnique({ where: { id } });
  if (!item || !isPublicPublication(item)) return new Response(null, { status: 404 });
  let value: unknown = publicPublication(item);
  for (const key of path) {
    if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, key)) return new Response(null, { status: 404 });
    value = (value as Record<string, unknown>)[key];
  }
  const match = typeof value === "string" && value.length <= 15_000_000 && value.match(/^data:(image\/(?:png|jpe?g|webp|gif|avif));base64,([a-z0-9+/=\r\n]+)$/i);
  if (!match) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(Buffer.from(match[2], "base64")), { headers: {
    "Content-Type": match[1], "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=300", "Content-Security-Policy": "default-src 'none'",
  } });
}
