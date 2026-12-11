import sharp from "sharp";
import { decodeHtmlEntities } from "./encodingUtils";
import { normalizeProviderLink } from "./providerLinks";

export type ProviderContact = {
  kind: "web" | "email" | "whatsapp" | "instagram" | "facebook" | "youtube" | "linkedin";
  url: string;
  label: string;
};

type MediaPage = { html: string; url: string };
type PublicUrl = (raw: unknown) => string | null;

function attribute(tag: string, name: string) {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return decodeHtmlEntities(match?.[1] ?? match?.[2] ?? "").trim();
}

function markup(html: string) {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
}

export function providerMediaPages(html: string, base: string, publicUrl: PublicUrl) {
  const pages = new Map<string, string>();
  for (const tag of markup(html).match(/<a\b[^>]*>/gi) ?? []) {
    try {
      const url = new URL(attribute(tag, "href"), base);
      if (url.origin !== new URL(base).origin) continue;
      const kind = url.pathname.match(/\/(galeria|gallery|habitaciones|rooms)\/?$/i)?.[1].toLowerCase();
      const safe = publicUrl(url.href);
      if (kind && safe && safe !== base) pages.set(/galeria|gallery/.test(kind) ? "gallery" : "rooms", safe);
    } catch {}
  }
  return [...pages.values()];
}

export function providerWebsiteContacts(pages: MediaPage[], website: string, publicEmail: string): ProviderContact[] {
  const entries: ProviderContact[] = [{ kind: "web", url: website, label: "" }];
  if (normalizeProviderLink(publicEmail, "email")) entries.push({ kind: "email", url: publicEmail, label: "" });
  const seen = new Set<string>();
  for (const page of pages) {
    for (const tag of markup(page.html).match(/<a\b[^>]*>/gi) ?? []) {
      const raw = attribute(tag, "href");
      const href = normalizeProviderLink(raw.startsWith("//") ? "https:" + raw : raw);
      if (!href) continue;
      const url = new URL(href);
      const host = url.hostname.replace(/^(www|m)\./, "");
      const path = url.pathname.replace(/\/$/, "");
      let kind: ProviderContact["kind"];
      let key = path.toLowerCase();
      if (host === "wa.me" || ["api.whatsapp.com", "web.whatsapp.com"].includes(host)) {
        const phone = host === "wa.me" ? path.slice(1) : url.searchParams.get("phone") ?? "";
        if (!/^\+?\d{7,15}$/.test(phone)) continue;
        kind = "whatsapp";
        key = phone.replace(/^\+/, "");
      } else if (host === "instagram.com" && /^\/[\w.]+$/.test(path) && !/^\/(?:p|reel|stories|explore|accounts)$/i.test(path)) {
        kind = "instagram";
      } else if (host === "facebook.com" && (path === "/profile.php" && /^\d+$/.test(url.searchParams.get("id") ?? "") || /^\/[\w.]+$/.test(path) && !/^\/(?:share|sharer(?:\.php)?|login(?:\.php)?|watch|reel|events|groups|posts|photo(?:\.php)?)$/i.test(path))) {
        kind = "facebook";
        if (path === "/profile.php") key += url.searchParams.get("id");
      } else if (host === "youtube.com" && /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)$/.test(path)) {
        kind = "youtube";
      } else if (host === "linkedin.com" && /^\/company\/[^/]+$/.test(path)) {
        kind = "linkedin";
      } else continue;
      const identity = kind + ":" + key;
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (kind !== "whatsapp" && path !== "/profile.php") url.search = "";
      url.hash = "";
      entries.push({ kind, url: url.href, label: "" });
      if (entries.length === 12) return entries;
    }
  }
  return entries;
}

export async function providerWebsiteImages(
  main: MediaPage,
  galleries: MediaPage[],
  publicUrl: PublicUrl,
  fetchImage: (url: string) => Promise<Response>,
) {
  let logo = "";
  const photos = new Map<string, string>();
  const keyFor = (url: string) => {
    const parsed = new URL(url);
    return parsed.pathname === "/_next/image" ? parsed.searchParams.get("url") ?? url : url;
  };
  function resolve(raw: string, base: string) {
    if (!raw || /^(?:data:|blob:)/i.test(raw)) return "";
    try {
      return publicUrl(new URL(raw, base).href) ?? "";
    } catch { return ""; }
  }
  function addPhoto(url: string) {
    if (url && (!logo || keyFor(url) !== keyFor(logo))) photos.set(keyFor(url), url);
  }
  const home = markup(main.html);
  for (const tag of home.match(/<img\b[^>]*>/gi) ?? []) {
    if (!/\blogo\b/i.test(attribute(tag, "alt"))) continue;
    logo = resolve(attribute(tag, "data-src") || attribute(tag, "src"), main.url);
    if (logo) break;
  }
  for (const tag of home.match(/<meta\b[^>]*>/gi) ?? []) {
    if (/^(?:og:image|twitter:image)$/i.test(attribute(tag, "property") || attribute(tag, "name"))) {
      addPhoto(resolve(attribute(tag, "content"), main.url));
    }
  }
  for (const page of [...galleries, main]) {
    for (const tag of markup(page.html).match(/<img\b[^>]*>/gi) ?? []) {
      const src = attribute(tag, "data-src") || attribute(tag, "src");
      const alt = attribute(tag, "alt");
      if ((!alt && page === main) || /\b(?:logo|flag|icono?|avatar|instagram|facebook|tripadvisor|widget|bandera|whatsapp|social|partner|review)\b/i.test(alt + " " + src)) continue;
      const width = Number(attribute(tag, "width"));
      if (width > 0 && width < 180) continue;
      addPhoto(resolve(src, page.url));
    }
  }

  async function load(url: string, isLogo = false) {
    if (!url) return "";
    try {
      const response = await fetchImage(url);
      if (!response.ok || !publicUrl(response.url || url)) return "";
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 12 || buffer.length > 4 * 1024 * 1024) return "";
      const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      const isPng = buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      const isWebp = buffer.toString("ascii",0,4) === "RIFF" && buffer.toString("ascii",8,12) === "WEBP";
      const isAvif = buffer.toString("ascii",4,12) === "ftypavif";
      if (!isJpeg && !isPng && !isWebp && !isAvif) return "";
      const image = sharp(buffer, { limitInputPixels: 20_000_000 });
      const metadata = await image.metadata();
      if (!["jpeg", "png", "webp", "avif"].includes(metadata.format ?? "")) return "";
      if (!isLogo && Math.max(metadata.width ?? 0, metadata.height ?? 0) < 320) return "";
      const webp = await image.rotate().resize({ width: isLogo ? 360 : 900, height: isLogo ? 360 : 900, fit: "inside", withoutEnlargement: true }).webp({ quality: isLogo ? 74 : 67 }).toBuffer();
      return webp.length <= 180 * 1024 ? `data:image/webp;base64,${webp.toString("base64")}` : "";
    } catch { return ""; }
  }
  const candidates = [...photos.values()].slice(0, 10);
  const logoData = load(logo, true);
  const images: string[] = [];
  for (let index = 0; index < candidates.length && images.length < 5; index += 5) {
    const results = await Promise.all(candidates.slice(index, index + 5).map(url => load(url)));
    for (const value of results) if (value && !images.includes(value) && images.length < 5) images.push(value);
  }
  return { images, logo: await logoData };
}
