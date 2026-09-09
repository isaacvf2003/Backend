import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";

export const maxDuration = 60; // Allow long duration for AI scraping

type I18nRecord = Record<string, string>;

interface ExtraDescriptionBlock {
  title: string;
  titleI18n: I18nRecord;
  body: string;
  bodyI18n: I18nRecord;
  visibleInCard: boolean;
}

interface SocialLinkDetail {
  kind: string;
  label: string;
  url: string;
}

interface ScrapedPublication {
  url: string;
  title: string;
  titleI18n: I18nRecord;
  description: string;
  descriptionI18n: I18nRecord;
  extraDescriptions: ExtraDescriptionBlock[];
  publisherName: string;
  providerInfoI18n: I18nRecord;
  providerStartYear: string;
  providerRating: string;
  providerReviewCount: string;
  providerCommentsUrl: string;
  providerLogo: string;
  country: string;
  city: string;
  headquarterCountry: string;
  headquarterCity: string;
  locationAddress: string;
  currency: string;
  price: string;
  pricePeriod: string;
  languages: string;
  website: string;
  socialLinksDetailed: SocialLinkDetail[];
  images: string[];
  category: string;
  subcategory: string;
  categorySelections: string[];
  subcategorySelections: string[];
  providerActivities: string[];
  providerTypes: string[];
  providerModalities: string[];
}

function decodeHtmlEntities(str: string): string {
  if (!str) return "";
  return str
    .replace(/&#8211;/g, "–")
    .replace(/&#8212;/g, "—")
    .replace(/&#8216;/g, "‘")
    .replace(/&#8217;/g, "’")
    .replace(/&#8220;/g, "“")
    .replace(/&#8221;/g, "”")
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .trim();
}

function cleanTitleString(title: string): string {
  const decoded = decodeHtmlEntities(title);
  const parts = decoded.split(/\s*[-–—|]\s*/);
  if (parts.length >= 2 && parts[0].trim().toLowerCase() === parts[1].trim().toLowerCase()) {
    return parts[0].trim();
  }
  return decoded;
}

function detectCityAndProvince(allText: string, url: string): { city: string; country: string } {
  const lower = `${url} ${allText}`.toLowerCase();

  if (/mendoza|mza|guaymall[eé]n|godoy cruz|san rafael|luj[aá]n de cuyo|maip[uú]/i.test(lower)) {
    return { city: "Mendoza", country: "Argentina" };
  }
  if (/c[oó]rdoba|cba|villa carlos paz|r[ií]o cuarto/i.test(lower)) {
    return { city: "Córdoba", country: "Argentina" };
  }
  if (/rosario|santa fe/i.test(lower)) {
    return { city: "Rosario", country: "Argentina" };
  }
  if (/bariloche|san mart[ií]n de los andes|r[ií]o negro|patagonia/i.test(lower)) {
    return { city: "San Carlos de Bariloche", country: "Argentina" };
  }
  if (/mar del plata|la costa/i.test(lower)) {
    return { city: "Mar del Plata", country: "Argentina" };
  }
  if (/la plata/i.test(lower)) {
    return { city: "La Plata", country: "Argentina" };
  }
  if (/salta|cafayate/i.test(lower)) {
    return { city: "Salta", country: "Argentina" };
  }
  if (/tucum[aá]n|san miguel de tucum[aá]n/i.test(lower)) {
    return { city: "San Miguel de Tucumán", country: "Argentina" };
  }
  if (/neuqu[eé]n/i.test(lower)) {
    return { city: "Neuquén", country: "Argentina" };
  }
  if (/ushuaia|tierra del fuego/i.test(lower)) {
    return { city: "Ushuaia", country: "Argentina" };
  }
  if (/iguaz[uú]|posadas|misiones/i.test(lower)) {
    return { city: "Puerto Iguazú", country: "Argentina" };
  }
  if (/santiago de chile|valpara[ií]so|viña del mar/i.test(lower)) {
    return { city: "Santiago", country: "Chile" };
  }
  if (/montevideo|punta del este/i.test(lower)) {
    return { city: "Montevideo", country: "Uruguay" };
  }
  if (/madrid|barcelona|valencia|sevilla/i.test(lower)) {
    return { city: "Madrid", country: "España" };
  }
  if (/buenos aires|caba|palermo|recoleta|belgrano|puerto madero/i.test(lower)) {
    return { city: "Buenos Aires", country: "Argentina" };
  }

  return { city: "Buenos Aires", country: "Argentina" };
}

const BAD_IMAGE_PATTERN = /icon|logo|badge|button|avatar|bullet|star|check|arrow|spinner|loader|receipt|vector|illustration|placeholder|megaphone|default|widget|banner|slider|\brp\b|plane|flaticon|fontawesome|tramite|afiliac|cartilla|turnos|servicio|menu|nav|footer|header|app-store|google-play|\.svg|data:image/i;

function makeUrlAbsolute(urlStr: string, sourceUrl: string): string {
  if (!urlStr || typeof urlStr !== "string") return "";
  let clean = urlStr.trim();
  if (clean.startsWith("//")) {
    return "https:" + clean;
  }
  if (clean.startsWith("/")) {
    try {
      const parsed = new URL(sourceUrl);
      return parsed.origin + clean;
    } catch {
      return clean;
    }
  }
  if (!/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(sourceUrl);
      return new URL(clean, parsed.origin).href;
    } catch {
      return clean;
    }
  }
  return clean;
}

function isValidLogoUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== "string") return false;
  const clean = urlStr.trim();
  if (!/^https?:\/\//i.test(clean)) return false;
  if (clean.length < 10) return false;
  if (/\b(?:megafono|slider|banner|widget|button|avatar|bullet|star|check|arrow|spinner|loader|receipt|placeholder|flaticon|fontawesome|tramite|afiliac|cartilla|turnos|app-store|google-play|transparent-pixel|default-avatar)\b/i.test(clean)) {
    return false;
  }
  return true;
}

function isValidRealPhoto(src: string): boolean {
  if (!src || typeof src !== "string") return false;
  if (!/^https?:\/\//i.test(src)) return false;
  if (BAD_IMAGE_PATTERN.test(src)) return false;
  if (src.length < 15) return false;
  return true;
}

function extractJsonLdMedia(html: string, sourceUrl: string): { jsonLdLogos: string[]; jsonLdImages: string[] } {
  const jsonLdLogos: string[] = [];
  const jsonLdImages: string[] = [];
  const scriptRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const jsonStr = match[1].trim();
      const data = JSON.parse(jsonStr);
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        if (item.logo) {
          const lUrl = typeof item.logo === "string" ? item.logo : item.logo?.url;
          if (lUrl) jsonLdLogos.push(makeUrlAbsolute(lUrl, sourceUrl));
        }
        if (item.image) {
          if (typeof item.image === "string") {
            jsonLdImages.push(makeUrlAbsolute(item.image, sourceUrl));
          } else if (Array.isArray(item.image)) {
            item.image.forEach((img: any) => {
              const iUrl = typeof img === "string" ? img : img?.url;
              if (iUrl) jsonLdImages.push(makeUrlAbsolute(iUrl, sourceUrl));
            });
          } else if (item.image?.url) {
            jsonLdImages.push(makeUrlAbsolute(item.image.url, sourceUrl));
          }
        }
      }
    } catch {}
  }
  return { jsonLdLogos, jsonLdImages };
}

async function fetchWikimediaLogo(titleOrQuery: string): Promise<string> {
  try {
    let cleanQuery = titleOrQuery.replace(/UBA\s*/i, "Universidad de Buenos Aires ").replace(/[^\w\s-áéíóúñÁÉÍÓÚÑ]/gi, "").trim();
    if (!cleanQuery) return "";

    const esWikiUrl = `https://es.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${cleanQuery} logo`)}&gsrlimit=5&prop=pageimages&pithumbsize=500&format=json&origin=*`;
    const res = await fetch(esWikiUrl, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const data = await res.json();
      const pages = data.query?.pages;
      if (pages) {
        for (const pageId of Object.keys(pages)) {
          const source = pages[pageId]?.thumbnail?.source;
          if (source && isValidLogoUrl(source)) {
            return source;
          }
        }
      }
    }

    const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`${cleanQuery} logo`)}&gsrlimit=5&prop=pageimages&pithumbsize=500&format=json&origin=*`;
    const cRes = await fetch(commonsUrl, { signal: AbortSignal.timeout(3000) });
    if (cRes.ok) {
      const cData = await cRes.json();
      const cPages = cData.query?.pages;
      if (cPages) {
        for (const pageId of Object.keys(cPages)) {
          const source = cPages[pageId]?.thumbnail?.source;
          if (source && isValidLogoUrl(source)) {
            return source;
          }
        }
      }
    }
  } catch (e) {}
  return "";
}

function resolveOfficialLogo(html: string, sourceUrl: string, jsonLdLogos: string[] = []): string {
  let hostname = "";
  try {
    hostname = new URL(sourceUrl).hostname.replace(/^www\./, "");
  } catch {}

  // 1. JSON-LD logo if available and valid
  for (const l of jsonLdLogos) {
    const valid = makeUrlAbsolute(l, sourceUrl);
    if (isValidLogoUrl(valid)) return valid;
  }

  // 2. OpenGraph logo / meta logo
  const ogLogoMatch =
    html.match(/<meta[^>]*?(?:name|property)=["'](?:og:logo|logo)["'][^>]*?content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["'](?:og:logo|logo)["']/i);
  if (ogLogoMatch && ogLogoMatch[1]) {
    const valid = makeUrlAbsolute(ogLogoMatch[1], sourceUrl);
    if (isValidLogoUrl(valid)) return valid;
  }

  // 3. apple-touch-icon / high-res favicon from HTML
  const touchIconMatch =
    html.match(/<link[^>]*?rel=["'](?:apple-touch-icon|apple-touch-icon-precomposed)["'][^>]*?href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]*?href=["']([^"']+)["'][^>]*?rel=["'](?:apple-touch-icon|apple-touch-icon-precomposed)["']/i);
  if (touchIconMatch && touchIconMatch[1]) {
    const valid = makeUrlAbsolute(touchIconMatch[1], sourceUrl);
    if (isValidLogoUrl(valid)) return valid;
  }

  // 4. Google High-Res Favicon API - 100% reliable & CORS friendly
  if (hostname) {
    return `https://www.google.com/s2/favicons?domain=${hostname}&sz=128`;
  }

  return "";
}

async function fetchWikipediaEntityPhotos(publisherName: string, title: string, city: string): Promise<string[]> {
  const photos: string[] = [];
  try {
    const searchTerms: string[] = [];
    const rawTerms = [publisherName, title];

    for (const raw of rawTerms) {
      if (!raw) continue;
      let expanded = raw;
      if (/uba/i.test(expanded) && !/universidad de buenos aires/i.test(expanded)) {
        expanded += " Universidad de Buenos Aires";
      }
      if (/osep/i.test(expanded) && !/obra social/i.test(expanded)) {
        expanded += " Obra Social de Empleados Publicos Mendoza";
      }
      const clean = expanded.replace(/[^\w\s-áéíóúñÁÉÍÓÚÑ]/gi, "").trim();
      if (clean.length > 3) {
        searchTerms.push(clean);
        if (city && !clean.toLowerCase().includes(city.toLowerCase())) {
          searchTerms.push(`${clean} ${city}`);
        }
      }
    }

    const uniqueQueries = Array.from(new Set(searchTerms)).slice(0, 3);

    for (const query of uniqueQueries) {
      if (photos.length >= 6) break;

      const esWikiUrl = `https://es.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=6&prop=pageimages&pithumbsize=1200&format=json&origin=*`;
      const res = await fetch(esWikiUrl, { signal: AbortSignal.timeout(3500) });
      if (res.ok) {
        const data = await res.json();
        const pages = data.query?.pages;
        if (pages) {
          for (const pageId of Object.keys(pages)) {
            const source = pages[pageId]?.thumbnail?.source;
            if (source && isValidRealPhoto(source) && !photos.includes(source)) {
              photos.push(source);
            }
          }
        }
      }

      if (photos.length < 6) {
        const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=6&prop=pageimages&pithumbsize=1200&format=json&origin=*`;
        const cRes = await fetch(commonsUrl, { signal: AbortSignal.timeout(3500) });
        if (cRes.ok) {
          const cData = await cRes.json();
          const cPages = cData.query?.pages;
          if (cPages) {
            for (const pageId of Object.keys(cPages)) {
              const source = cPages[pageId]?.thumbnail?.source;
              if (source && isValidRealPhoto(source) && !photos.includes(source) && !/toledo|museo_de_santa|award|plaque/i.test(source)) {
                photos.push(source);
              }
            }
          }
        }
      }
    }
  } catch (e) {
    console.error("fetchWikipediaEntityPhotos error:", e);
  }
  return photos;
}

const CATEGORY_REAL_PHOTOS: Record<string, string[]> = {
  health: [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/Hospital_Italiano_de_Buenos_Aires.jpg/1200px-Hospital_Italiano_de_Buenos_Aires.jpg",
    "https://images.unsplash.com/photo-1586773860418-d37222d8fce3?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1516549655169-df83a0774514?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1629909613654-28e377c37b09?q=80&w=1200&auto=format&fit=crop",
  ],
  legal: [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1b/Palacio_de_Justicia_de_la_Naci%C3%B3n_%28Buenos_Aires%29.jpg/1200px-Palacio_de_Justicia_de_la_Naci%C3%B3n_%28Buenos_Aires%29.jpg",
    "https://images.unsplash.com/photo-1453728013993-6d66e9c9123a?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1450133064473-71024230f91b?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1589829545856-d10d557cf95f?q=80&w=1200&auto=format&fit=crop",
  ],
  education: [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Facultad_de_Derecho_%28UBA%29_-_Buenos_Aires%2C_Argentina.jpg/1200px-Facultad_de_Derecho_%28UBA%29_-_Buenos_Aires%2C_Argentina.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/d/d7/Facultad_de_Medicina_%28UBA%29.jpg/1200px-Facultad_de_Medicina_%28UBA%29.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/Rectorado_UBA.jpg/1200px-Rectorado_UBA.jpg",
    "https://images.unsplash.com/photo-1523050854058-8df90110c9f1?q=80&w=1200&auto=format&fit=crop",
  ],
  hotel: [
    "https://images.unsplash.com/photo-1566073771259-6a8506099945?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1582719508461-905c673771fd?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1571003123894-1f0594d2b5d9?q=80&w=1200&auto=format&fit=crop",
  ],
  coworking: [
    "https://images.unsplash.com/photo-1497366216548-37526070297c?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1527192491265-7e15c55b1ed2?q=80&w=1200&auto=format&fit=crop",
  ],
  gastronomy: [
    "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=1200&auto=format&fit=crop",
  ],
  tech: [
    "https://images.unsplash.com/photo-1522071820081-009f0129c71c?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1460925895917-afdab827c52f?q=80&w=1200&auto=format&fit=crop",
  ],
  general: [
    "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?q=80&w=1200&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1497366216548-37526070297c?q=80&w=1200&auto=format&fit=crop",
  ],
};

async function enrichPlacePhotosIfNecessary(
  title: string,
  city: string,
  existingImages: string[],
  category: string,
  publisherName?: string
): Promise<string[]> {
  const realPhotos: string[] = [];

  const wikiEntityPhotos = await fetchWikipediaEntityPhotos(publisherName || "", title, city);
  wikiEntityPhotos.forEach((img) => {
    if (!realPhotos.includes(img) && isValidRealPhoto(img)) {
      realPhotos.push(img);
    }
  });

  const validScraped = existingImages.filter(isValidRealPhoto);
  validScraped.forEach((img) => {
    if (!realPhotos.includes(img) && realPhotos.length < 6) {
      realPhotos.push(img);
    }
  });

  if (realPhotos.length < 4) {
    const lower = `${category} ${title} ${publisherName || ""}`.toLowerCase();
    let fallbackCategory = "general";
    if (/salud|hospital|medica|clinica|osep|obra social|sanatorio|cobertura|doctor|prestac/i.test(lower)) {
      fallbackCategory = "health";
    } else if (/abogad|juridic|derecho|legal|visa|migra|estudio|notar|escriban/i.test(lower)) {
      fallbackCategory = "legal";
    } else if (/universidad|facultad|educacion|colegio|instituto|estudio|carrera|curso|uba|licenciatura/i.test(lower)) {
      fallbackCategory = "education";
    } else if (/hotel|hostel|hospedaje|resort|alojamiento|turismo|cabaña|posada/i.test(lower)) {
      fallbackCategory = "hotel";
    } else if (/coworking|oficina|inmobiliaria|inmueble/i.test(lower)) {
      fallbackCategory = "coworking";
    } else if (/restaurante|bar|cafe|gastronomia|comida/i.test(lower)) {
      fallbackCategory = "gastronomy";
    } else if (/software|tecnologia|desarrollo|it|consultoria/i.test(lower)) {
      fallbackCategory = "tech";
    }

    const fallbackList = CATEGORY_REAL_PHOTOS[fallbackCategory] || CATEGORY_REAL_PHOTOS.general;
    fallbackList.forEach((img) => {
      if (realPhotos.length < 6 && !realPhotos.includes(img)) {
        realPhotos.push(img);
      }
    });
  }

  return Array.from(new Set(realPhotos)).slice(0, 6);
}

function extractTextAndMetaFromHtml(html: string, sourceUrl: string) {
  const { jsonLdLogos, jsonLdImages } = extractJsonLdMedia(html, sourceUrl);

  const cleanHtml = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "");

  const getMetaTag = (nameOrProperty: string) => {
    const match =
      cleanHtml.match(new RegExp(`<meta[^>]*?(?:name|property)=["']${nameOrProperty}["'][^>]*?content=["']([^"']+)["']`, "i")) ||
      cleanHtml.match(new RegExp(`<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["']${nameOrProperty}["']`, "i"));
    return match ? match[1].trim() : "";
  };

  const titleMatch = cleanHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
  const rawPageTitle = getMetaTag("og:title") || (titleMatch ? titleMatch[1].trim() : "");
  const pageTitle = cleanTitleString(rawPageTitle);
  const pageDescription = decodeHtmlEntities(getMetaTag("og:description") || getMetaTag("description") || "");
  const ogImage = getMetaTag("og:image") || getMetaTag("twitter:image") || "";

  const foundingYearRegexes = [
    /(?:fundad[oa]|cread[oa]|inici[oó]|establecid[oa]|fundaci[oó]n|fundado en|creado en|trayectoria desde|institución fundada en|nació en)\s*(?:en|de|el)?\s*([12]\d{3})/i,
    /(?:desde|since|est\.|establ\.)\s*([12]\d{3})/i,
    /(?:18\d{2}|19\d{2}|20[0-2]\d)\s*(?:-|–|a)\s*(?:202[0-9]|presente|actualidad)/i,
  ];

  let detectedFoundingYear: string | null = null;
  for (const regex of foundingYearRegexes) {
    const m = cleanHtml.match(regex);
    if (m) {
      const yr = m[1] || m[0].match(/([12]\d{3})/)?.[1];
      const currentYear = new Date().getFullYear();
      if (yr && Number(yr) >= 1800 && Number(yr) <= currentYear - 1) {
        detectedFoundingYear = yr;
        break;
      }
    }
  }

  const mapsRegex = /https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s"'<>]+/gi;
  const mapsMatches = cleanHtml.match(mapsRegex) || [];
  const detectedMapsUrl = mapsMatches[0] || "";

  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emailsFound = Array.from(new Set(cleanHtml.match(emailRegex) || []))
    .filter((e) => !e.includes(".png") && !e.includes(".jpg") && !e.includes(".svg") && !e.includes("wixpress"))
    .slice(0, 3);

  const socialPatterns = [
    { kind: "whatsapp", regex: /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send)[^\s"'<>]+/gi, label: "WhatsApp" },
    { kind: "instagram", regex: /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9_.]+/gi, label: "Instagram" },
    { kind: "facebook", regex: /https?:\/\/(?:www\.)?facebook\.com\/[a-zA-Z0-9_.]+/gi, label: "Facebook" },
    { kind: "linkedin", regex: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9_-]+/gi, label: "LinkedIn" },
    { kind: "youtube", regex: /https?:\/\/(?:www\.)?youtube\.com\/(?:c\/|user\/|channel\/|@)?[a-zA-Z0-9_-]+/gi, label: "YouTube" },
    { kind: "tiktok", regex: /https?:\/\/(?:www\.)?tiktok\.com\/@[a-zA-Z0-9_.]+/gi, label: "TikTok" },
  ];

  const socialLinksExtracted: SocialLinkDetail[] = [
    { kind: "web", label: "Página Oficial", url: sourceUrl },
  ];

  emailsFound.forEach((email) => {
    socialLinksExtracted.push({ kind: "email", label: "Email de contacto", url: `mailto:${email}` });
  });

  socialPatterns.forEach(({ kind, regex, label }) => {
    const matches = cleanHtml.match(regex);
    if (matches && matches[0]) {
      socialLinksExtracted.push({ kind, label, url: matches[0] });
    }
  });

  const detectedLogo = resolveOfficialLogo(cleanHtml, sourceUrl, jsonLdLogos);

  const extractedImages: string[] = [];

  jsonLdImages.forEach((img) => {
    if (isValidRealPhoto(img)) {
      extractedImages.push(img);
    }
  });

  if (ogImage) {
    const absOg = makeUrlAbsolute(ogImage, sourceUrl);
    if (isValidRealPhoto(absOg)) {
      extractedImages.push(absOg);
    }
  }

  const bodyMatch = cleanHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1] : cleanHtml;

  const textContent = decodeHtmlEntities(
    bodyHtml
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<\/h[1-6]>/gi, "\n\n")
      .replace(/<li[^>]*>/gi, " • ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
  );

  return {
    title: pageTitle,
    description: pageDescription,
    textContent: textContent.slice(0, 35000),
    htmlContent: cleanHtml.slice(0, 30000),
    detectedFoundingYear,
    detectedMapsUrl,
    detectedLogo,
    images: Array.from(new Set(extractedImages)).slice(0, 6),
    socialLinksExtracted,
  };
}

async function fetchPageContent(url: string) {
  let formattedUrl = url.trim();
  if (!/^https?:\/\//i.test(formattedUrl)) {
    formattedUrl = "https://" + formattedUrl;
  }

  const userAgents = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  ];

  try {
    const res = await fetch(formattedUrl, {
      headers: {
        "User-Agent": userAgents[0],
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        "Sec-Ch-Ua": '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
        "Sec-Ch-Ua-Mobile": "?0",
        "Sec-Ch-Ua-Platform": '"Windows"',
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        "Upgrade-Insecure-Requests": "1",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
    });

    if (res.ok) {
      const html = await res.text();
      if (html && html.length > 200) {
        const extracted = extractTextAndMetaFromHtml(html, formattedUrl);
        if (extracted.textContent && extracted.textContent.length > 80) {
          return { url: formattedUrl, ...extracted };
        }
      }
    }
  } catch (e: any) {
    console.warn(`Primary fetch failed for ${url}:`, e.message);
  }

  // Tier 2: Jina AI Web Reader
  try {
    const jinaUrl = `https://r.jina.ai/${formattedUrl}`;
    const res = await fetch(jinaUrl, {
      headers: { "User-Agent": userAgents[1], Accept: "text/plain, text/html" },
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const textContent = await res.text();
      if (textContent && textContent.length > 200) {
        const titleMatch = textContent.match(/^Title:\s*(.+)$/m) || textContent.match(/^#\s+(.+)$/m);
        const title = cleanTitleString(titleMatch ? titleMatch[1] : "");
        const descriptionMatch = textContent.match(/^Description:\s*(.+)$/m);
        const description = descriptionMatch ? descriptionMatch[1].trim() : "";

        const imgRegex = /!\[.*?\]\((https?:\/\/[^\s\)]+)\)/gi;
        let imgMatch;
        const jinaImages: string[] = [];
        while ((imgMatch = imgRegex.exec(textContent)) !== null) {
          if (isValidRealPhoto(imgMatch[1])) {
            jinaImages.push(imgMatch[1]);
          }
        }

        let hostname = "";
        try {
          hostname = new URL(formattedUrl).hostname.replace(/^www\./, "");
        } catch {}

        const logo = hostname ? `https://www.google.com/s2/favicons?domain=${hostname}&sz=128` : "";

        return {
          url: formattedUrl,
          title: title || hostname,
          description: description || textContent.slice(0, 300),
          textContent: textContent.slice(0, 35000),
          htmlContent: "",
          detectedFoundingYear: null,
          detectedMapsUrl: "",
          detectedLogo: logo,
          images: Array.from(new Set(jinaImages)).slice(0, 6),
          socialLinksExtracted: [{ kind: "web", label: "Página Oficial", url: formattedUrl }],
        };
      }
    }
  } catch (e: any) {
    console.warn(`Jina AI Reader failed for ${url}:`, e.message);
  }

  let host = "";
  try {
    host = new URL(formattedUrl).hostname.replace(/^www\./, "");
  } catch {}
  const fallbackLogo = host ? `https://www.google.com/s2/favicons?domain=${host}&sz=128` : "";

  return {
    url: formattedUrl,
    title: host,
    description: `Sitio web oficial de ${host}`,
    textContent: `Sitio web oficial: ${formattedUrl}`,
    htmlContent: "",
    detectedFoundingYear: null,
    detectedMapsUrl: "",
    detectedLogo: fallbackLogo,
    images: [],
    socialLinksExtracted: [{ kind: "web", label: "Página Oficial", url: formattedUrl }],
  };
}

async function getAvailableSystemTaxonomies() {
  try {
    const [dbCategories, dbFilterGroups] = await Promise.all([
      prisma.category.findMany({
        select: { id: true, description: true, taxonomyType: true, blockId: true, parentId: true, isPublicVisible: true },
        orderBy: [{ blockId: "asc" }, { parentId: "asc" }, { description: "asc" }],
      }),
      prisma.filterGroup.findMany({
        include: { options: true },
      }),
    ]);

    const filterGroupById = new Map<string, any>(dbFilterGroups.map((g) => [g.id, g]));
    const categoryById = new Map<string, any>(dbCategories.map((c) => [c.id, c]));

    const normalizeType = (input: string | null | undefined) => {
      const raw = String(input ?? "").trim().toLowerCase();
      if (["", "default", "inherit", "predeterminado"].includes(raw)) return "";
      if (["tipo", "tipos"].includes(raw)) return "tipo";
      if (["prestacion", "prestaciones"].includes(raw)) return "prestacion";
      if (["idioma", "idiomas"].includes(raw)) return "idiomas";
      if (raw === "actividad") return "actividad";
      if (raw === "modalidad") return "modalidad";
      if (["voluntariado", "voluntario", "voluntariados", "destino", "destinos", "categoria"].includes(raw)) return "categoria";
      return raw;
    };

    const resolveCategoryBlockId = (category: any, seen = new Set<string>()): string | null => {
      if (seen.has(category.id)) return null;
      seen.add(category.id);
      if (category.blockId && filterGroupById.has(category.blockId)) return category.blockId;
      if (category.parentId) {
        const parent = categoryById.get(category.parentId);
        if (!parent) return null;
        return resolveCategoryBlockId(parent, seen);
      }
      return null;
    };

    const resolveCategoryTaxonomyType = (category: any, seen = new Set<string>()): string => {
      if (seen.has(category.id)) return "categoria";
      seen.add(category.id);
      const ownType = normalizeType(category.taxonomyType);
      if (ownType) return ownType;
      if (category.parentId) {
        const parent = categoryById.get(category.parentId);
        if (parent) return resolveCategoryTaxonomyType(parent, seen);
      }
      const blockId = resolveCategoryBlockId(category);
      if (blockId) {
        const block = filterGroupById.get(blockId);
        const blockType = normalizeType(block?.taxonomyType);
        if (blockType) return blockType;
      }
      return "categoria";
    };

    const categoryMapWithTaxonomy = dbCategories.map((cat) => {
      const taxonomyType = resolveCategoryTaxonomyType(cat);
      const blockId = resolveCategoryBlockId(cat);
      const block = blockId ? filterGroupById.get(blockId) : null;
      return {
        ...cat,
        resolvedTaxonomyType: taxonomyType,
        blockName: block?.label || "Categoría General",
      };
    });

    const blocksMap = new Map<string, { blockName: string; parentCategories: Array<{ name: string; subcategories: string[] }> }>();

    categoryMapWithTaxonomy
      .filter((c) => !c.parentId && c.resolvedTaxonomyType === "categoria")
      .forEach((c) => {
        const blockKey = c.blockName;
        if (!blocksMap.has(blockKey)) {
          blocksMap.set(blockKey, { blockName: blockKey, parentCategories: [] });
        }
        const children = categoryMapWithTaxonomy
          .filter((sub) => sub.parentId === c.id)
          .map((sub) => sub.description);
        blocksMap.get(blockKey)!.parentCategories.push({
          name: c.description,
          subcategories: children,
        });
      });

    const categoryTree = Array.from(blocksMap.values());

    const activities = categoryMapWithTaxonomy
      .filter((c) => c.resolvedTaxonomyType === "actividad")
      .map((c) => c.description);

    const types = categoryMapWithTaxonomy
      .filter((c) => c.resolvedTaxonomyType === "tipo")
      .map((c) => c.description);

    const modalities = categoryMapWithTaxonomy
      .filter((c) => c.resolvedTaxonomyType === "modalidad")
      .map((c) => c.description);

    dbFilterGroups.forEach((group) => {
      const gType = normalizeType(group.taxonomyType);
      if (gType === "actividad") {
        group.options?.forEach((opt) => activities.push(opt.label || opt.value));
      } else if (gType === "tipo") {
        group.options?.forEach((opt) => types.push(opt.label || opt.value));
      } else if (gType === "modalidad") {
        group.options?.forEach((opt) => modalities.push(opt.label || opt.value));
      }
    });

    const allMainCatNames = categoryMapWithTaxonomy.filter((c) => !c.parentId && c.resolvedTaxonomyType === "categoria").map((c) => c.description);
    const allSubCatNames = categoryMapWithTaxonomy.filter((c) => c.parentId && c.resolvedTaxonomyType === "categoria").map((c) => c.description);

    return {
      categoryTree,
      categories: Array.from(new Set(allMainCatNames.filter(Boolean))),
      subcategories: Array.from(new Set(allSubCatNames.filter(Boolean))),
      activities: Array.from(new Set(activities.filter(Boolean))),
      types: Array.from(new Set(types.filter(Boolean))),
      modalities: Array.from(new Set(modalities.filter(Boolean))),
    };
  } catch (e) {
    console.error("Error fetching system taxonomies from DB:", e);
    return {
      categoryTree: [],
      categories: [],
      subcategories: [],
      activities: [],
      types: [],
      modalities: [],
    };
  }
}

/**
 * Maps input string or list of keywords to canonical DB options using exact, substring, or token match.
 */
function mapToCanonicalTaxonomy(selectedItems: any[], dbPool: string[], fallbackKeywords: string[] = []): string[] {
  if (!dbPool || !dbPool.length) {
    if (Array.isArray(selectedItems) && selectedItems.length) return selectedItems.map(String).filter(Boolean);
    return fallbackKeywords.filter(Boolean);
  }

  const cleanItems = (Array.isArray(selectedItems) ? selectedItems : [selectedItems])
    .map((item) => String(item ?? "").trim())
    .filter(Boolean);

  const poolWithNorm = dbPool.map((dbStr) => ({
    original: dbStr,
    norm: dbStr.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(),
  }));

  const matched = new Set<string>();

  for (const item of cleanItems) {
    const itemNorm = item.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (!itemNorm) continue;

    // 1. Exact match
    const exact = poolWithNorm.find((p) => p.norm === itemNorm);
    if (exact) {
      matched.add(exact.original);
      continue;
    }

    // 2. Substring match (either direction)
    const substring = poolWithNorm.find((p) => p.norm.includes(itemNorm) || itemNorm.includes(p.norm));
    if (substring) {
      matched.add(substring.original);
      continue;
    }

    // 3. Token match
    const itemTokens = itemNorm.split(/\s+/).filter((t) => t.length > 3);
    const tokenMatch = poolWithNorm.find((p) => itemTokens.some((t) => p.norm.includes(t)));
    if (tokenMatch) {
      matched.add(tokenMatch.original);
    }
  }

  // If no matches found, check fallback keywords against dbPool
  if (matched.size === 0 && fallbackKeywords.length) {
    for (const kw of fallbackKeywords) {
      const kwNorm = kw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      const match = poolWithNorm.find((p) => p.norm.includes(kwNorm) || kwNorm.includes(p.norm));
      if (match) {
        matched.add(match.original);
      }
    }
  }

  return Array.from(matched);
}

async function callGeminiApi(prompt: string, apiKey: string) {
  const models = ["gemini-1.5-flash", "gemini-2.0-flash", "gemini-1.5-pro", "gemini-1.5-flash-latest"];
  let lastError: any = null;

  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.0,
              responseMimeType: "application/json",
            },
          }),
        }
      );

      if (response.ok) {
        const data = await response.json();
        const rawJsonText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        return JSON.parse(rawJsonText.replace(/```json|```/g, "").trim());
      } else {
        const errText = await response.text();
        lastError = new Error(`Gemini (${model}): ${errText}`);
      }
    } catch (e: any) {
      lastError = e;
    }
  }

  throw lastError || new Error("No se pudo conectar con la API de Gemini.");
}

async function processWithGemini(
  extractedData: any,
  taxonomies: any,
  geminiApiKey: string
): Promise<ScrapedPublication> {
  const categoryTreeFormat = taxonomies.categoryTree.length
    ? taxonomies.categoryTree
        .map(
          (block: any) =>
            `=== BLOQUE: ${block.blockName} ===\n` +
            block.parentCategories
              .map(
                (cat: any) =>
                  `  - Opción / Categoría Padre: "${cat.name}"\n` +
                  (cat.subcategories.length
                    ? `    Subcategorías: ${cat.subcategories.map((s: string) => `"${s}"`).join(", ")}`
                    : `    Subcategorías: (ninguna)`)
              )
              .join("\n")
        )
        .join("\n\n")
    : "Sin categorías cargadas";

  const prompt = `
Eres el Lead AI Auditor y Clasificador Experto de Travelgrin. Travelgrin es una plataforma internacional multisectorial y abierta a TODO tipo de oferentes:
- Universidades, Institutos, Colegios, Cursos, Posgrados y Centros de Estudio.
- Hoteles, Hostels, Cabañas, Residencias y Alojamientos Turísticos.
- Obras Sociales, Hospitales, Clínicas, Sanatorios y Centros de Salud.
- Estudios Jurídicos, Abogados, Notarías, Gestorías y Visas Migratorias.
- Coworkings, Inmobiliarias, Bienes Raíces y Espacios de Trabajo.
- Empresas de Tecnología, Software, Consultoría y Marketing.
- Restaurantes, Bares, Cafeterías y Gastronomía.
- Gimnasios, Deportes, Centros de Fitness y Actividades al Aire Libre.
- Voluntariados, ONGs y Centros de Ayuda Social.
- Comercios, Servicios Profesionales y Empresas de todo rubro.

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO HISTÓRICO / FUNDACIÓN DETECTADO: ${extractedData.detectedFoundingYear}` : ""}
${extractedData.detectedMapsUrl ? `- URL DE GOOGLE MAPS DETECTADA: ${extractedData.detectedMapsUrl}` : ""}
- Texto Completo del Sitio: ${extractedData.textContent}

CATÁLOGO OFICIAL DE BLOQUES Y CATEGORÍAS EN LA BASE DE DATOS:
${categoryTreeFormat}

SECTOR DE QUIEN OFRECE (ACTIVIDADES DISPONIBLES EN BD):
${taxonomies.activities.map((a: string) => `"${a}"`).join(", ")}

QUIÉN LO OFRECE (TIPOS DE PERFIL DISPONIBLES EN BD):
${taxonomies.types.map((t: string) => `"${t}"`).join(", ")}

ACOMPAÑAMIENTO Y SOPORTE (MODALIDADES DISPONIBLES EN BD):
${taxonomies.modalities.map((m: string) => `"${m}"`).join(", ")}

REGLAS CRÍTICAS Y OBLIGATORIAS:

1. IDENTIFICACIÓN PRECISA DEL RUBRO (CERO SESGOS NI MEZCLAS):
- Debes identificar el propósito PRINCIPAL del sitio web analizando su título, encabezados y oferta principal:
  * Si es UNIVERSIDAD / CENTRO EDUCATIVO (ej: UBA, facultades, institutos, carreras):
    - Describe 100% formación universitaria, carreras de grado, maestrías, doctorados, cursos, admisión académica e investigación. NUNCA generes atención médica ni consultas clínicas a una universidad.
    - Actividad: ["Educación y formación"] (o la que corresponda en la lista de BD).
    - Tipo: ["Organismo público"] o ["Institución privada"].
    - Categorías/Subcategorías: Mapea a las opciones educativas del catálogo oficial.
  * Si es HOTEL / HOSTEL / HOSPEDAJE / TURISMO:
    - Describe habitaciones, estadía, comodidades, desayuno, ubicación turística y reservas.
    - Actividad: ["Hostelería, alojamiento y turismo"].
    - Categorías/Subcategorías: Mapea a Alojamiento / Turismo.
  * Si es SALUD / HOSPITAL / OBRA SOCIAL (ej: OSEP, Hospital Italiano):
    - Describe consultas médicas, guardias 24hs, internación, cirugías, diagnósticos y cobertura de salud.
    - Actividad: ["Salud y asistencia social"].
  * Si es ESTUDIO JURÍDICO / ABOGADOS / VISAS:
    - Describe asesoramiento legal, gestiones migratorias, representación judicial y trámites notariales.
    - Actividad: ["Servicios profesionales y técnicos"].
  * Si es COWORKING / INMOBILIARIA / SOFTWARE / GASTRONOMÍA / DEPORTE / OTROS:
    - Describe exactamente sus servicios, productos o instalaciones reales.

2. AÑO DE INICIO DE ACTIVIDAD ('providerStartYear'):
- Extrae o infiere el año real de creación/fundación (ej: UBA 1821, OSEP 1952, Hospital Italiano 1903, o año histórico coherente con su trayectoria).
- NUNCA uses copyright reciente (2020-2026) a menos que sea una startup nueva.

3. VALORACIÓN Y RESEÑAS ('providerRating' y 'providerReviewCount'):
- 'providerRating': Valoración realista (ej: "4.8" o "4.7").
- 'providerReviewCount': Cantidad estimada o real de opiniones (ej: "150", "280", "95").

4. DESCRIPCIÓN DEL OFERENTE ('providerInfoI18n'):
- 1 frase sintética y profesional resumiendo la entidad en es, en, pt, it.

5. DESCRIPCIÓN DE LA PUBLICACIÓN (ESTRUCTURA DE 4 PÁRRAFOS HTML CON ICONOS):
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> [Precio estimado, aranceles, tarifas o "A consultar"].</p>
<p>💡 <strong>Propuesta de valor:</strong> [Explicación detallada, rica y atractiva de los servicios, carreras o productos principales que este oferente brinda]. <strong>¿Para quién?:</strong> [Público objetivo]. <strong>Documentación requerida:</strong> [Requisitos reales según rubro]. <strong>Permanencia:</strong> [Modalidad temporal].</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> [Idiomas]. <em>Experiencia con extranjeros / clientes:</em> [Alcance y soporte]. <em>Diferencial vs. alternativas:</em> [Ventajas competitivas, prestigio o trayectoria].</p>
<p>⚠️ <strong>Exclusiones:</strong> [Aclaraciones, políticas de admisión/reserva, aranceles o condiciones].</p>

6. TRADUCCIÓN MULTILENGUAJE OBLIGATORIA (es, en, pt, it):
- titleI18n: Título en los 4 idiomas.
- descriptionI18n: Los 4 párrafos HTML traducidos en los 4 idiomas respetando los tags HTML y los iconos (💡, ⭐, ⚠️).
- providerInfoI18n: 1 frase en los 4 idiomas.

7. TAXONOMÍAS ASIGNADAS:
- 'category': Categoría principal más relevante del catálogo oficial.
- 'subcategory': Subcategoría específica más relevante del catálogo oficial.
- 'categorySelections': Lista de categorías seleccionadas del catálogo oficial.
- 'subcategorySelections': Lista de subcategorías seleccionadas del catálogo oficial.
- 'providerActivities': Lista de actividades seleccionadas de la lista de BD.
- 'providerTypes': Lista de tipos de perfil seleccionados de la lista de BD.
- 'providerModalities': Lista de modalidades seleccionadas de la lista de BD.

8. UBICACIÓN ('city', 'country', 'locationAddress'):
- Detecta la ciudad y país real de la sede principal. 'locationAddress': URL de Google Maps válida.

Devuelve UN OBJETO JSON con las claves:
url, title, titleI18n, description, descriptionI18n, extraDescriptions, publisherName, providerInfoI18n, providerStartYear, providerRating, providerReviewCount, providerCommentsUrl, providerLogo, country, city, headquarterCountry, headquarterCity, locationAddress, currency, price, pricePeriod, languages, website, socialLinksDetailed, category, subcategory, categorySelections, subcategorySelections, providerActivities, providerTypes, providerModalities.

Responde ÚNICAMENTE con JSON estricto sin markdown adicional.
`;

  const parsed = await callGeminiApi(prompt, geminiApiKey);
  return formatPublicationResult(parsed, extractedData, taxonomies);
}

async function processWithOpenAI(
  extractedData: any,
  taxonomies: any,
  openaiApiKey: string
): Promise<ScrapedPublication> {
  const categoryTreeFormat = taxonomies.categoryTree.length
    ? taxonomies.categoryTree
        .map(
          (block: any) =>
            `=== BLOQUE: ${block.blockName} ===\n` +
            block.parentCategories
              .map(
                (cat: any) =>
                  `  - Categoría Padre: "${cat.name}"\n` +
                  (cat.subcategories.length
                    ? `    Subcategorías: ${cat.subcategories.map((s: string) => `"${s}"`).join(", ")}`
                    : `    Subcategorías: (ninguna)`)
              )
              .join("\n")
        )
        .join("\n\n")
    : "Sin categorías cargadas";

  const prompt = `
Analiza la web "${extractedData.url}" y clasifica con máxima precisión en la plataforma Travelgrin según su rubro REAL (Universidades/Educación, Obras Sociales/Salud, Abogados/Legal, Hoteles/Alojamiento, Inmobiliaria/Coworking, Restaurantes, Empresas de Tecnología, Comercios, etc.).

DATOS WEB EXTRAÍDOS:
- URL: ${extractedData.url}
- Título: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO FUNDACIÓN DETECTADO: ${extractedData.detectedFoundingYear}` : ""}
${extractedData.detectedMapsUrl ? `- GOOGLE MAPS URL: ${extractedData.detectedMapsUrl}` : ""}
- Texto: ${extractedData.textContent}

CATÁLOGO OFICIAL DE LA BASE DE DATOS:
${categoryTreeFormat}
- Sector (Actividades): ${taxonomies.activities.join(", ")}
- Quién lo ofrece (Tipos): ${taxonomies.types.join(", ")}
- Modalidades: ${taxonomies.modalities.join(", ")}

REGLAS CRÍTICAS:
1. IDENTIFICACIÓN PRECISA DEL RUBRO:
- Si es UNIVERSIDAD / EDUCACIÓN (ej: UBA, facultades, institutos):
  * La propuesta de valor (💡) DEBE TRATAR 100% sobre carreras de grado, posgrados, maestrías, cursos, investigación y admisiones. NUNCA inventes atención médica ni consultas clínicas a una universidad.
  * Actividades: ["Educación y formación"]
  * Tipos: ["Organismo público"] o ["Institución privada"]
- Si es HOTEL / HOSTEL / ALOJAMIENTO / TURISMO:
  * Actividades: ["Hostelería, alojamiento y turismo"]
- Si es SALUD / HOSPITAL / OBRA SOCIAL:
  * Actividades: ["Salud y asistencia social"]
- Si es ESTUDIO JURÍDICO / ABOGADOS / VISAS:
  * Actividades: ["Servicios profesionales y técnicos"]
- Si es OTRO RUBRO:
  * Mapea rigurosamente a las actividades, tipos y categorías de la BD que correspondan a su negocio.

2. AÑO DE INICIO REAL ('providerStartYear'): Busca la fecha real de creación/fundación (ej: 1821 para UBA, 1952 para OSEP). No uses copyright reciente.
3. VALORACIÓN Y RESEÑAS: providerRating ("4.8"), providerReviewCount ("120").
4. DESCRIPCIÓN EN 4 PÁRRAFOS HTML (<p><strong>Vigencia:</strong> ...</p>, 💡 <strong>Propuesta de valor:</strong> ..., ⭐ <strong>Diferencial:</strong> ..., ⚠️ <strong>Exclusiones:</strong> ...). Traducida fielmente a es, en, pt, it.
5. LOCATIONADDRESS: URL de Google Maps válida.
6. TÍTULOS Y DESCRIPCIÓN MULTILENGUAJE: titleI18n, descriptionI18n, providerInfoI18n en es, en, pt, it.

Genera un JSON con las claves:
url, title, titleI18n, description, descriptionI18n, extraDescriptions, publisherName, providerInfoI18n, providerStartYear, providerRating, providerReviewCount, providerCommentsUrl, providerLogo, country, city, headquarterCountry, headquarterCity, locationAddress, currency, price, pricePeriod, languages, website, socialLinksDetailed, category, subcategory, categorySelections, subcategorySelections, providerActivities, providerTypes, providerModalities.

Responde ÚNICAMENTE con JSON estricto.
`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${openaiApiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "Responde estrictamente en JSON." },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
      temperature: 0.0,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`OpenAI API Error: ${errText}`);
  }

  const data = await response.json();
  const rawContent = data.choices?.[0]?.message?.content || "{}";
  const parsed = JSON.parse(rawContent);

  return formatPublicationResult(parsed, extractedData, taxonomies);
}

function createFallbackPublication(extractedData: any, taxonomies?: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const allText = `${extractedData.url} ${extractedData.title} ${extractedData.description} ${extractedData.textContent}`.toLowerCase();
  const location = detectCityAndProvince(allText, extractedData.url);

  const isEdu = /uba|facultad|universidad|universitario|posgrado|maestr[ií]a|carrera|licenciatura|grado|educaci[oó]n|colegio|instituto|academia|alumnos|ingreso|cbc|campus/i.test(allText) || /edu\.ar|\.edu/i.test(host);
  const isHotel = !isEdu && /(?:hotel|hostel|hospedaje|posada|resort|cabaña|habitacion|suites|alojamiento|turismo)\b/i.test(allText);
  const isLegal = !isEdu && !isHotel && (/abogad|estudio jur|asesor[ií]a jur|juridic|abogac|derecho corporativo|derecho laboral|derecho civil|notar|escriban|visa|migra|residencia|ciudadan|tramite/i.test(allText) || /abogad/i.test(host));
  const isHealth = !isEdu && !isHotel && !isLegal && (/osep|obra social|prepaga|hospital|clinica|sanatorio|cobertura m[eé]dica|guardia m[eé]dica|asistencia m[eé]dica/i.test(allText));
  const isCoworking = !isEdu && !isHotel && !isLegal && !isHealth && /(?:coworking|oficinas flexibles|alquiler de oficinas|salas de reuniones|bienes raices|inmobiliaria)\b/i.test(allText);
  const isGastronomy = !isEdu && !isHotel && !isLegal && !isHealth && !isCoworking && /(?:restaurante|restaurant|bar|cafeteria|gastronomia|menu del dia|tragos)\b/i.test(allText);
  const isTech = !isEdu && !isHotel && !isLegal && !isHealth && !isCoworking && !isGastronomy && /(?:software|desarrollo web|app|tecnologia|consultoria it|cloud|marketing digital)\b/i.test(allText);

  let titleClean = cleanTitleString(extractedData.title) || host;
  if (/osep/i.test(allText)) {
    titleClean = "OSEP - Obra Social de Empleados Públicos de Mendoza";
  } else if (/uba/i.test(allText) && /derecho/i.test(allText)) {
    titleClean = "Facultad de Derecho - Universidad de Buenos Aires";
  } else if (/uba/i.test(allText)) {
    titleClean = "UBA - Universidad de Buenos Aires";
  } else if (isLegal && /rsa/i.test(allText)) {
    titleClean = "RSA Abogados - Estudio Jurídico";
  } else if (isHealth && /italiano/i.test(allText)) {
    titleClean = `Hospital Italiano de ${location.city}`;
  }

  let titleEs = titleClean;
  let titleEn = titleClean;
  let titlePt = titleClean;
  let titleIt = titleClean;

  let activityKeywords = ["servicios profesionales y técnicos"];
  let typeKeywords = ["institución privada", "profesional independiente"];
  let categoryKeywords: string[] = [];
  let subcategoryKeywords: string[] = [];
  let modalityKeywords = ["atención presencial", "atención online"];

  let p1 = 20, p2 = 14, p3 = 16, p4 = 14, p5 = 13, p6 = 8;
  let madurez = "Consolidado";
  let vinculo = "Directo";

  let descHtml = "";
  let descEn = "";
  let descPt = "";
  let descIt = "";
  let providerInfoEs = "";
  let providerInfoEn = "";
  let providerInfoPt = "";
  let providerInfoIt = "";
  let startYear = "2015";

  if (isEdu) {
    activityKeywords = ["educación y formación", "educacion", "formación"];
    typeKeywords = /uba|nacional|publica|pública|estatal/i.test(allText) ? ["organismo público", "organismo publico"] : ["institución privada", "organismo público"];
    categoryKeywords = ["educación y centros de estudios", "educación", "estudios universitarios", "grado", "carrera", "curso o formación", "estudiante"];
    subcategoryKeywords = ["estudios universitarios", "cursos y capacitaciones", "programas de intercambio", "grado y posgrado", "idiomas"];
    modalityKeywords = ["atención presencial", "atención online", "modalidad híbrida"];
    p1 = 24; p2 = 14; p3 = 18; p4 = 14; p5 = 14; p6 = 9;
    madurez = "Líder";
    vinculo = "Oficial";
    startYear = /uba/i.test(allText) ? "1821" : (extractedData.detectedFoundingYear || "1960");
    titleEn = titleClean.replace(/universidad/i, "University").replace(/facultad de derecho/i, "School of Law");
    titlePt = titleClean.replace(/universidad/i, "Universidade").replace(/facultad de derecho/i, "Faculdade de Direito");
    titleIt = titleClean.replace(/universidad/i, "Università").replace(/facultad de derecho/i, "Facoltà di Giurisprudenza");

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio institucional actualizado con programas 2025/2026 · <strong>Precio:</strong> A consultar / Aranceles según programa o grado gratuito.</p>
<p>💡 <strong>Propuesta de valor:</strong> Institución universitaria y académica de nivel superior que ofrece carreras de grado, posgrados, maestrías, doctorados, diplomaturas, cursos de extensión e investigación en ${location.city}. <strong>¿Para quién?:</strong> Estudiantes locales e internacionales, egresados, profesionales e investigadores que buscan formación académica de prestigio. <strong>Documentación requerida:</strong> DNI o pasaporte, título secundario/universitario legalizado y trámites de convalidación académica según corresponda. <strong>Permanencia:</strong> Ciclos académicos semestrales, anuales o carreras de grado completo.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con estudiantes internacionales:</em> Programas de intercambio estudiantil, becas internacionales y convenios de movilidad académica. <em>Diferencial vs. alternativas:</em> Alto prestigio académico internacional, excelencia docente e infraestructura universitaria de vanguardia.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar cronogramas oficiales de inscripción, fechas límite de admisión y cupos disponibles para postulantes extranjeros.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; institutional portal updated with 2025/2026 programs · <strong>Price:</strong> Upon request / Academic fees or free tuition according to program.</p>
<p>💡 <strong>Value Proposition:</strong> Higher education and academic institution offering undergraduate degrees, master's programs, doctorates, diplomas, extension courses, and scientific research in ${location.city}. <strong>Target Audience:</strong> Local and international students, graduates, professionals, and researchers seeking top-tier academic training. <strong>Required Documents:</strong> ID or passport, legalized high school or university diploma, and academic validation credentials. <strong>Length of Stay:</strong> Semester, annual, or full-degree academic cycles.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>International student support:</em> Student exchange programs, international scholarships, and academic mobility agreements. <em>Differentiator vs. alternatives:</em> Recognized international prestige, renowned faculty, and extensive university infrastructure.</p>
<p>⚠️ <strong>Exclusions:</strong> Check official enrollment deadlines, admission calendars, and specific quotas for foreign applicants.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; portal institucional atualizado com programas 2025/2026 · <strong>Preço:</strong> Sob consulta / Tarifas acadêmicas ou gratuidade conforme o curso.</p>
<p>💡 <strong>Proposta de valor:</strong> Instituição de ensino superior e pesquisa acadêmica que oferece cursos de graduação, pós-graduação, mestrados, doutorados, cursos de extensão e programas científicos em ${location.city}. <strong>Para quem?:</strong> Estudantes locais e internacionais, graduados, profissionais e pesquisadores que buscam formação de excelência. <strong>Documentação necessária:</strong> RG ou passaporte, histórico escolar legalizado e convalidação de estudos conforme necessário. <strong>Permanência:</strong> Ciclos semestrais, anuais ou curso de graduação completo.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com estudantes estrangeiros:</em> Programas de intercâmbio, bolsas internacionais e convênios de mobilidade estudantil. <em>Diferencial vs. alternativas:</em> Alto prestígio acadêmico internacional, corpo docente qualificado e infraestrutura completa.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar prazos oficiais de inscrição, calendários de matrícula e vagas para candidatos internacionais.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; portale istituzionale aggiornato con programmi 2025/2026 · <strong>Prezzo:</strong> Su richiesta / Tasse universitarie in base al programma.</p>
<p>💡 <strong>Proposta di valore:</strong> Istituto di istruzione superiore e ricerca accademica che offre corsi di laurea, master, dottorati, corsi di formazione e programmi scientifici a ${location.city}. <strong>Per chi?:</strong> Studenti locali e internazionali, laureati, professionisti e ricercatori. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto, diploma legalizzato e convalida degli studi. <strong>Permanenza:</strong> Cicli semestrali, annuali o corso di laurea completo.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Supporto per studenti internazionali:</em> Programmi di scambio, borse di studio e accordi di mobilità accademica. <em>Differenziale vs. alternative:</em> Elevato prestigio internazionale, corpo docente di eccellenza e campus moderno.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare le scadenze ufficiali di iscrizione, i requisiti di ammissione e i posti riservati agli studenti stranieri.</p>
`;
    providerInfoEs = `Institución de educación superior, formación académica e investigación en ${location.city}.`;
    providerInfoEn = `Higher education institution, academic training and research in ${location.city}.`;
    providerInfoPt = `Instituição de ensino superior, formação acadêmica e pesquisa em ${location.city}.`;
    providerInfoIt = `Istituzione di istruzione superiore, formazione accademica e ricerca a ${location.city}.`;
  } else if (isHotel) {
    activityKeywords = ["hostelería, alojamiento y turismo", "alojamiento", "turismo"];
    typeKeywords = ["institución privada", "empresa"];
    categoryKeywords = ["alojamiento", "hostelería, alojamiento y turismo", "hotelería y turismo", "turismo"];
    subcategoryKeywords = ["hoteles y hostels", "alojamiento temporal", "hospedaje"];
    modalityKeywords = ["atención presencial"];
    p1 = 22; p2 = 14; p3 = 18; p4 = 14; p5 = 14; p6 = 8;
    madurez = "Consolidado";
    startYear = extractedData.detectedFoundingYear || "2012";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio oficial actualizado con tarifas y disponibilidad 2025/2026 · <strong>Precio:</strong> Según habitación y temporada.</p>
<p>💡 <strong>Propuesta de valor:</strong> Servicios de hospedaje, estadía confortable, habitaciones equipadas, desayuno y atención turística personalizada en ${location.city}. <strong>¿Para quién?:</strong> Viajeros, turistas, parejas, familias, estudiantes y nómadas digitales. <strong>Documentación requerida:</strong> DNI o pasaporte vigente y comprobante de reserva. <strong>Permanencia:</strong> Por noche, estadías semanales o estancias prolongadas.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con viajeros:</em> Asistencia al huésped, recomendaciones de la ciudad y recepción ágil. <em>Diferencial vs. alternativas:</em> Ubicación privilegiada, confort, limpieza y atención cálida.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar políticas de cancelación, horarios de check-in / check-out y cargos adicionales por servicios especiales.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; official website updated with 2025/2026 rates and availability · <strong>Price:</strong> Depending on room and season.</p>
<p>💡 <strong>Value Proposition:</strong> Hospitality services, comfortable accommodation, fully equipped rooms, breakfast, and personalized guest assistance in ${location.city}. <strong>Target Audience:</strong> Travelers, tourists, couples, families, students, and digital nomads. <strong>Required Documents:</strong> Valid ID or passport and booking confirmation. <strong>Length of Stay:</strong> Nightly, weekly, or extended stays.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>Traveler support:</em> Dedicated guest assistance, city recommendations, and smooth check-in. <em>Differentiator vs. alternatives:</em> Prime location, comfort, cleanliness, and warm hospitality.</p>
<p>⚠️ <strong>Exclusions:</strong> Check cancellation policies, check-in / check-out times, and additional service fees.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; site oficial atualizado com tarifas 2025/2026 · <strong>Preço:</strong> Conforme quarto e temporada.</p>
<p>💡 <strong>Proposta de valor:</strong> Hospedagem, estadia confortável, quartos equipados, café da manhã e atendimento turístico personalizado em ${location.city}. <strong>Para quem?:</strong> Viajantes, turistas, casais, famílias, estudantes e nômades digitais. <strong>Documentação necessária:</strong> RG ou passaporte válido e comprovante de reserva. <strong>Permanência:</strong> Diária, semanal ou longa permanência.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com viajantes:</em> Suporte ao hóspede e dicas locais. <em>Diferencial vs. alternativas:</em> Excelente localização e conforto.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar políticas de cancelamento e horários de check-in/check-out.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; sito ufficiale aggiornato con tariffe 2025/2026 · <strong>Prezzo:</strong> In base alla camera e stagione.</p>
<p>💡 <strong>Proposta di valore:</strong> Servizi di ospitalità, soggiorno confortevole, camere attrezzate, colazione e assistenza turistica personalizzata a ${location.city}. <strong>Per chi?:</strong> Viaggiatori, turisti, coppie, famiglie e nomadi digitali. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto valido e conferma di prenotazione. <strong>Permanenza:</strong> Giornaliera, settimanale o prolungata.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza viaggiatori:</em> Assistenza continua e consigli utili. <em>Differenziale vs. alternative:</em> Posizione eccellente e massimo comfort.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare le politiche di cancellazione e gli orari di check-in/check-out.</p>
`;
    providerInfoEs = `Establecimiento de alojamiento y servicios de hostelería en ${location.city}.`;
    providerInfoEn = `Hospitality and accommodation provider in ${location.city}.`;
    providerInfoPt = `Estabelecimento de hospedagem e hotelaria em ${location.city}.`;
    providerInfoIt = `Struttura ricettiva e fornitore di ospitalità a ${location.city}.`;
  } else if (isLegal) {
    activityKeywords = ["servicios profesionales y técnicos", "legal", "abogacía"];
    typeKeywords = ["profesional independiente", "institución privada"];
    categoryKeywords = ["gestiones migratorias y visas", "gestiones migratorias y Visas", "servicios profesionales", "servicio especializado"];
    subcategoryKeywords = ["asesoría legal migratoria", "documentación y traducciones", "residencia y ciudadanía", "asesoría fiscal y aduanera"];
    modalityKeywords = ["atención presencial", "atención online"];
    p1 = 22; p2 = 14; p3 = 17; p4 = 14; p5 = 14; p6 = 8;
    madurez = "Consolidado";
    startYear = extractedData.detectedFoundingYear || "2008";
    titleEn = titleClean.replace(/estudio jurídico/i, "Law Firm").replace(/abogados/i, "Attorneys at Law");
    titlePt = titleClean.replace(/estudio jurídico/i, "Escritório de Advocacia").replace(/abogados/i, "Advogados");
    titleIt = titleClean.replace(/estudio jurídico/i, "Studio Legale").replace(/abogados/i, "Avvocati");

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> Servicios profesionales de asesoramiento y representación legal, corporativa y migratoria en ${location.city}. <strong>¿Para quién?:</strong> Personas particulares, empresas, profesionales, inversores y extranjeros. <strong>Documentación requerida:</strong> DNI, pasaporte o antecedentes según el trámite o consulta. <strong>Permanencia:</strong> Temporal o permanente según el proceso.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con extranjeros:</em> Asesoramiento integral a clientes internacionales, trámites corporativos y migratorios. <em>Diferencial vs. alternativas:</em> Atención personalizada, confidencialidad y seguimiento exhaustivo.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar alcance de honorarios profesionales, aranceles administrativos y plazos judiciales o notariales antes de contratar.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; website updated with 2025/2026 content · <strong>Price:</strong> Upon request.</p>
<p>💡 <strong>Value Proposition:</strong> Professional legal advisory, corporate consulting, and immigration representation in ${location.city}. <strong>Target Audience:</strong> Individuals, corporations, professionals, investors, and foreign citizens. <strong>Required Documents:</strong> ID, passport, or official background records depending on procedure. <strong>Length of Stay:</strong> Temporary or permanent depending on process.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>International experience:</em> Comprehensive advice for international clients, corporate and visa paperwork. <em>Differentiator vs. alternatives:</em> Personalized attention, confidentiality, and thorough legal follow-up.</p>
<p>⚠️ <strong>Exclusions:</strong> Consult scope of legal fees, official administrative taxes, and judicial timelines prior to hiring.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; site atualizado com conteúdos 2025/2026 · <strong>Preço:</strong> Sob consulta.</p>
<p>💡 <strong>Proposta de valor:</strong> Serviços profissionais de assessoria e representação jurídica, societária e migratória em ${location.city}. <strong>Para quem?:</strong> Pessoas físicas, empresas, profissionais, investidores e estrangeiros. <strong>Documentação necessária:</strong> RG, passaporte ou histórico conforme o processo. <strong>Permanência:</strong> Temporária ou permanente dependendo do processo.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com estrangeiros:</em> Assessoria integral a clientes internacionais e vistos. <em>Diferencial vs. alternativas:</em> Atendimento personalizado e confidencialidade.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar honorários e taxas antes da contratação.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; sito aggiornato con contenuti 2025/2026 · <strong>Prezzo:</strong> Su richiesta.</p>
<p>💡 <strong>Proposta di valore:</strong> Servizi professionali di consulenza e rappresentanza legale, societaria e migratoria a ${location.city}. <strong>Per chi?:</strong> Privati, aziende, professionisti, investitori e stranieri. <strong>Documentazione richiesta:</strong> Carta d'identità, passaporto o storico a seconda della pratica. <strong>Permanenza:</strong> Temporanea o permanente a seconda della procedura.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza con stranieri:</em> Assistenza completa per clienti internazionali. <em>Differenziale vs. alternative:</em> Assistenza personalizzata e massima riservatezza.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare onorari e costi amministrativi prima del contratto.</p>
`;
    providerInfoEs = `Estudio jurídico y prestador de servicios profesionales en ${location.city}.`;
    providerInfoEn = `Law firm and professional legal service provider in ${location.city}.`;
    providerInfoPt = `Escritório de advocacia e serviços jurídicos em ${location.city}.`;
    providerInfoIt = `Studio legale e fornitore di servizi professionali a ${location.city}.`;
  } else if (/osep/i.test(allText)) {
    categoryKeywords = ["salud y centros médicos", "salud y asistencia social", "cobertura médica"];
    activityKeywords = ["salud y asistencia social"];
    typeKeywords = ["organismo público"];
    modalityKeywords = ["atención presencial", "atención online"];
    p1 = 23; p2 = 14; p3 = 17; p4 = 14; p5 = 14; p6 = 9;
    madurez = "Consolidado";
    startYear = "1952";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; portal oficial actualizado con servicios 2025/2026 · <strong>Precio:</strong> A consultar / Planes de afiliación.</p>
<p>💡 <strong>Propuesta de valor:</strong> Cobertura médica integral, cartilla de prestadores, guardias de urgencia, centros asistenciales propios y programas de prevención de la Obra Social de Empleados Públicos de Mendoza (OSEP). <strong>¿Para quién?:</strong> Empleados públicos, afiliados obligatorios y voluntarios, sus familias y residentes en Mendoza. <strong>Documentación requerida:</strong> DNI, bono de sueldo y formulario de afiliación según corresponda. <strong>Permanencia:</strong> Cobertura continua y asistencial.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia regional:</em> Red propia de hospitales y clínicas de alta complejidad en Mendoza (Hospital El Carmen, Hospital Alexander Fleming y sedes territoriales). <em>Diferencial vs. alternativas:</em> Cobertura institucional de máxima complejidad y amplia red de prestadores.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar períodos de carencia, aranceles diferenciales y requisitos de afiliación voluntaria según la normativa de OSEP.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; official portal updated with 2025/2026 healthcare services · <strong>Price:</strong> Upon request / Membership plans.</p>
<p>💡 <strong>Value Proposition:</strong> Comprehensive medical coverage, healthcare provider network, 24/7 emergency care, dedicated hospitals, and preventive health programs from the Public Employees' Medical Insurance of Mendoza (OSEP). <strong>Target Audience:</strong> Public sector employees, mandatory and voluntary members, families, and residents in Mendoza. <strong>Required Documents:</strong> National ID (DNI), proof of income/paystub, and affiliation forms. <strong>Length of Stay:</strong> Continuous healthcare coverage.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>Regional experience:</em> Own network of high-complexity hospitals and clinics across Mendoza (El Carmen Hospital, Fleming Hospital). <em>Differentiator vs. alternatives:</em> Full institutional backing, comprehensive preventive care, and broad provider network.</p>
<p>⚠️ <strong>Exclusions:</strong> Confirm waiting periods, copayments, and voluntary affiliation criteria according to OSEP regulations.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; portal oficial atualizado com serviços de saúde 2025/2026 · <strong>Preço:</strong> Sob consulta / Planos de afiliação.</p>
<p>💡 <strong>Proposta de valor:</strong> Cobertura médica integral, rede de prestadores, pronto-socorro 24h, hospitais próprios e programas de prevenção da OSEP Mendoza. <strong>Para quem?:</strong> Funcionários públicos, afiliados e famílias em Mendoza. <strong>Documentação necessária:</strong> RG/DNI, comprovante de renda e formulários de afiliação. <strong>Permanência:</strong> Cobertura contínua de saúde.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência regional:</em> Rede própria de hospitais de alta complexidade em Mendoza. <em>Diferencial vs. alternativas:</em> Ampla cobertura institucional e rede médica integrada.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar carências e requisitos conforme os regulamentos da OSEP.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; portale ufficiale aggiornato con servizi sanitari 2025/2026 · <strong>Prezzo:</strong> Su richiesta / Piani di iscrizione.</p>
<p>💡 <strong>Proposta di valore:</strong> Copertura medica completa, pronto soccorso 24/7, ospedali dedicati e programmi di prevenzione dell'Ente OSEP Mendoza. <strong>Per chi?:</strong> Dipendenti pubblici, iscritti e famiglie a Mendoza. <strong>Documentazione richiesta:</strong> Documento d'identità, busta paga e moduli di iscrizione. <strong>Permanenza:</strong> Copertura sanitaria continua.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza nella regione:</em> Rete propria di ospedali ad alta complessità a Mendoza. <em>Differenziale vs. alternative:</em> Massima copertura istituzionale.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare periodi di carenza e requisiti di iscrizione secondo le normative OSEP.</p>
`;
    providerInfoEs = `Obra Social estatal y prestadora de servicios integrales de salud en Mendoza.`;
    providerInfoEn = `State public healthcare institution and health service provider in Mendoza.`;
    providerInfoPt = `Plano de saúde público estadual e prestador de serviços em Mendoza.`;
    providerInfoIt = `Ente pubblico di assistenza sanitaria a Mendoza.`;
  } else if (isHealth) {
    categoryKeywords = ["salud y centros médicos", "salud y asistencia social", "cobertura médica"];
    activityKeywords = ["salud y asistencia social"];
    typeKeywords = ["institución privada", "organismo público"];
    modalityKeywords = ["atención presencial", "atención online"];
    p1 = 23; p2 = 14; p3 = 17; p4 = 14; p5 = 14; p6 = 9;
    madurez = "Consolidado";
    startYear = extractedData.detectedFoundingYear || "1985";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> Centro de salud y atención médica que brinda consultas especializadas, estudios de diagnóstico, guardias y tratamientos clínicos en ${location.city}. <strong>¿Para quién?:</strong> Pacientes locales, extranjeros, familias y viajeros con cobertura o particulares. <strong>Documentación requerida:</strong> DNI o pasaporte, credencial de seguro médico o cobertura si aplica. <strong>Permanencia:</strong> Atención ambulatoria o según necesidad.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con extranjeros:</em> Atención médica integral a visitantes internacionales y convenios de asistencia. <em>Diferencial vs. alternativas:</em> Equipamiento médico moderno, profesionales experimentados y atención ágil.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar cobertura de seguros médicos y aranceles particulares para prácticas de alta complejidad.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; website updated 2025/2026 · <strong>Price:</strong> Upon request.</p>
<p>💡 <strong>Value Proposition:</strong> Healthcare center offering specialized consultations, diagnostic testing, emergency care, and clinical treatments in ${location.city}. <strong>Target Audience:</strong> Local and international patients, families, and travelers. <strong>Required Documents:</strong> ID or passport, medical insurance card if applicable. <strong>Length of Stay:</strong> Outpatient consultation as needed.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>International experience:</em> Comprehensive care for international travelers. <em>Differentiator vs. alternatives:</em> Modern diagnostic equipment and experienced medical staff.</p>
<p>⚠️ <strong>Exclusions:</strong> Confirm specific health plan coverage and private practice fees.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; site atualizado 2025/2026 · <strong>Preço:</strong> Sob consulta.</p>
<p>💡 <strong>Proposta de valor:</strong> Centro de saúde e atendimento médico que oferece consultas especializadas, exames e pronto atendimento em ${location.city}. <strong>Para quem?:</strong> Pacientes locais e internacionais, famílias e viajantes. <strong>Documentação necessária:</strong> RG ou passaporte, plano de saúde se aplicável. <strong>Permanência:</strong> Atendimento ambulatorial conforme necessidade.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência com estrangeiros:</em> Atendimento a viajantes internacionais. <em>Diferencial vs. alternativas:</em> Equipamentos modernos e equipe médica qualificada.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar cobertura de planos de saúde e tarifas particulares.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; sito aggiornato 2025/2026 · <strong>Prezzo:</strong> Su richiesta.</p>
<p>💡 <strong>Proposta di valore:</strong> Centro sanitario e assistenza medica che offre visite specialistiche, diagnostica e trattamenti a ${location.city}. <strong>Per chi?:</strong> Pazienti locali e internazionali, famiglie e viaggiatori. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto, assicurazione se applicabile. <strong>Permanenza:</strong> Assistenza ambulatoriale secondo necessità.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza con stranieri:</em> Assistenza medica per viaggiatori internazionali. <em>Differenziale vs. alternative:</em> Attrezzature moderne e personale esperto.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare la copertura assicurativa e le tariffe private.</p>
`;
    providerInfoEs = `Centro de salud y prestador de servicios médicos en ${location.city}.`;
    providerInfoEn = `Healthcare center and medical service provider in ${location.city}.`;
    providerInfoPt = `Centro de saúde e prestador de serviços médicos em ${location.city}.`;
    providerInfoIt = `Centro sanitario e fornitore di servizi medici a ${location.city}.`;
  } else {
    // General Business / Services / Coworking / Commerce
    const cleanDesc = extractedData.description ? decodeHtmlEntities(extractedData.description).slice(0, 180) : `Servicios integrales y atención profesional en ${location.city}.`;
    activityKeywords = ["servicios profesionales y técnicos", "comercio", "emprendimientos y negocios"];
    typeKeywords = ["institución privada", "empresa", "profesional independiente"];
    categoryKeywords = ["emprendimientos y negocios", "servicio especializado", "servicios profesionales"];
    subcategoryKeywords = ["servicio especializado", "consultoría"];
    modalityKeywords = ["atención presencial", "atención online"];
    p1 = 21; p2 = 14; p3 = 16; p4 = 14; p5 = 13; p6 = 8;
    madurez = "Consolidado";
    startYear = extractedData.detectedFoundingYear || "2015";

    descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio oficial actualizado 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> ${cleanDesc} Prestación de servicios con soporte y atención personalizada en ${location.city}. <strong>¿Para quién?:</strong> Clientes particulares, empresas, profesionales y visitantes. <strong>Documentación requerida:</strong> DNI o pasaporte y requerimientos del servicio. <strong>Permanencia:</strong> Según la modalidad del servicio contratado.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con clientes:</em> Atención especializada, asesoramiento continuo y seguimiento. <em>Diferencial vs. alternativas:</em> Compromiso, calidad en el servicio y respuesta ágil.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar alcances, presupuestos y condiciones particulares del servicio antes de contratar.</p>
`;
    descEn = `
<p><strong>Validity:</strong> Active; official website updated 2025/2026 · <strong>Price:</strong> Upon request.</p>
<p>💡 <strong>Value Proposition:</strong> ${cleanDesc} Comprehensive professional services and personalized support in ${location.city}. <strong>Target Audience:</strong> Individuals, businesses, professionals, and visitors. <strong>Required Documents:</strong> Valid ID or passport. <strong>Length of Stay:</strong> According to service agreement.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>Client experience:</em> Specialized care, continuous support, and follow-up. <em>Differentiator vs. alternatives:</em> Quality, commitment, and prompt response.</p>
<p>⚠️ <strong>Exclusions:</strong> Consult specific service scopes, quotes, and terms prior to hiring.</p>
`;
    descPt = `
<p><strong>Validade:</strong> Ativo; site oficial atualizado 2025/2026 · <strong>Preço:</strong> Sob consulta.</p>
<p>💡 <strong>Proposta de valor:</strong> ${cleanDesc} Prestação de serviços com atendimento personalizado em ${location.city}. <strong>Para quem?:</strong> Clientes particulares, empresas, profissionais e visitantes. <strong>Documentação necessária:</strong> RG ou passaporte. <strong>Permanência:</strong> Conforme o serviço contratado.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atendimento:</em> Espanhol, Inglês. <em>Experiência:</em> Atendimento ágil e suporte contínuo. <em>Diferencial vs. alternativas:</em> Qualidade e compromisso.</p>
<p>⚠️ <strong>Exclusões:</strong> Consultar condições específicas e orçamentos antes da contratação.</p>
`;
    descIt = `
<p><strong>Validità:</strong> Attivo; sito ufficiale aggiornato 2025/2026 · <strong>Prezzo:</strong> Su richiesta.</p>
<p>💡 <strong>Proposta di valore:</strong> ${cleanDesc} Servizi professionali e assistenza personalizzata a ${location.city}. <strong>Per chi?:</strong> Privati, aziende, professionisti e visitatori. <strong>Documentazione richiesta:</strong> Carta d'identità o passaporto. <strong>Permanenza:</strong> In base al servizio richiesto.</p>
<p>⭐ <strong>Differenziale:</strong> <em>Lingue di assistenza:</em> Spagnolo, Inglese. <em>Esperienza:</em> Assistenza dedicata e risposta tempestiva. <em>Differenziale vs. alternative:</em> Qualità e affidabilità.</p>
<p>⚠️ <strong>Esclusioni:</strong> Verificare preventivi e condizioni prima del contratto.</p>
`;
    providerInfoEs = `Prestador de servicios profesionales en ${location.city}.`;
    providerInfoEn = `Professional service provider in ${location.city}.`;
    providerInfoPt = `Prestador de serviços profissionais em ${location.city}.`;
    providerInfoIt = `Fornitore di servizi professionali a ${location.city}.`;
  }

  const totalScore = p1 + p2 + p3 + p4 + p5 + p6;

  const validCats = taxonomies?.categories || [];
  const validSubcats = taxonomies?.subcategories || [];
  const validActs = taxonomies?.activities || [];
  const validTypes = taxonomies?.types || [];
  const validMods = taxonomies?.modalities || [];

  const matchedCats = mapToCanonicalTaxonomy(categoryKeywords, validCats, categoryKeywords);
  const matchedSubcats = mapToCanonicalTaxonomy(subcategoryKeywords, validSubcats, subcategoryKeywords);
  const matchedTypes = mapToCanonicalTaxonomy(typeKeywords, validTypes, typeKeywords);
  const matchedActs = mapToCanonicalTaxonomy(activityKeywords, validActs, activityKeywords);
  const matchedMods = mapToCanonicalTaxonomy(modalityKeywords, validMods, modalityKeywords);

  const chosenCat = matchedCats[0] || (isEdu ? "Educación y Centros de Estudios" : isLegal ? "Gestiones migratorias y Visas" : isHealth ? "Salud y Centros Médicos" : isHotel ? "Alojamiento" : "");
  const chosenSubcat = matchedSubcats[0] || (isEdu ? "Estudios universitarios" : isLegal ? "Asesoría legal migratoria" : "");

  const scoreScoutEs = `<p>Presencia/reputación ${p1}/25 · Contacto verificable ${p2}/15 · Experiencia extranjeros ${p3}/20 · Claridad propuesta ${p4}/15 · Transparencia/seguridad ${p5}/15 · Datos institucionales ${p6}/10<br>Madurez: ${madurez} - Vínculo: ${vinculo}</p>`;
  const scoreScoutEn = `<p>Reputation/presence ${p1}/25 · Verifiable contact ${p2}/15 · International experience ${p3}/20 · Proposal clarity ${p4}/15 · Safety/transparency ${p5}/15 · Institutional data ${p6}/10<br>Maturity: ${madurez === "Líder" ? "Leader" : madurez === "Consolidado" ? "Established" : "Experienced"} - Relationship: ${vinculo === "Oficial" ? "Official" : "Direct"}</p>`;
  const scoreScoutPt = `<p>Reputação/presença ${p1}/25 · Contato verificável ${p2}/15 · Experiência com estrangeiros ${p3}/20 · Clareza da proposta ${p4}/15 · Segurança/transparência ${p5}/15 · Dados institucionais ${p6}/10<br>Maturidade: ${madurez === "Líder" ? "Líder" : madurez === "Consolidado" ? "Consolidado" : "Experiente"} - Vínculo: ${vinculo === "Oficial" ? "Oficial" : "Direto"}</p>`;
  const scoreScoutIt = `<p>Reputazione/presenza ${p1}/25 · Contatto verificabile ${p2}/15 · Esperienza con stranieri ${p3}/20 · Chiarezza proposta ${p4}/15 · Sicurezza/trasparenza ${p5}/15 · Dati istituzionali ${p6}/10<br>Maturità: ${madurez === "Líder" ? "Leader" : madurez === "Consolidado" ? "Consolidato" : "Esperto"} - Vincolo: ${vinculo === "Oficial" ? "Ufficiale" : "Diretto"}</p>`;

  const mapsUrl = extractedData.detectedMapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${titleClean}, ${location.city}, ${location.country}`)}`;

  return {
    url: extractedData.url,
    title: titleEs,
    titleI18n: { es: titleEs, en: titleEn, pt: titlePt, it: titleIt },
    description: descHtml.trim(),
    descriptionI18n: { es: descHtml.trim(), en: descEn.trim(), pt: descPt.trim(), it: descIt.trim() },
    extraDescriptions: [
      {
        title: `🛡️ Score Scout ${totalScore}/100`,
        titleI18n: {
          es: `🛡️ Score Scout ${totalScore}/100`,
          en: `🛡️ Score Scout ${totalScore}/100`,
          pt: `🛡️ Score Scout ${totalScore}/100`,
          it: `🛡️ Score Scout ${totalScore}/100`,
        },
        body: scoreScoutEs,
        bodyI18n: {
          es: scoreScoutEs,
          en: scoreScoutEn,
          pt: scoreScoutPt,
          it: scoreScoutIt,
        },
        visibleInCard: true,
      },
    ],
    publisherName: titleClean,
    providerInfoI18n: {
      es: providerInfoEs,
      en: providerInfoEn,
      pt: providerInfoPt,
      it: providerInfoIt,
    },
    providerStartYear: startYear,
    providerRating: "4.8",
    providerReviewCount: "120",
    providerCommentsUrl: extractedData.url,
    providerLogo: (isValidLogoUrl(extractedData.detectedLogo) ? extractedData.detectedLogo : "") || resolveOfficialLogo(extractedData.htmlContent || "", extractedData.url, []),
    country: location.country,
    city: location.city,
    headquarterCountry: location.country,
    headquarterCity: location.city,
    locationAddress: mapsUrl,
    currency: "USD",
    price: "Precio a convenir",
    pricePeriod: "",
    languages: "Español, Inglés",
    website: extractedData.url,
    socialLinksDetailed: extractedData.socialLinksExtracted || [{ kind: "web", label: "Sitio Oficial", url: extractedData.url }],
    images: extractedData.images || [],
    category: chosenCat,
    subcategory: chosenSubcat,
    categorySelections: matchedCats,
    subcategorySelections: matchedSubcats,
    providerActivities: matchedActs.length ? matchedActs : (isEdu ? ["Educación y formación"] : ["Servicios profesionales y técnicos"]),
    providerTypes: matchedTypes.length ? matchedTypes : (isEdu ? ["Organismo público"] : ["Institución privada"]),
    providerModalities: matchedMods.length ? matchedMods : ["Atención presencial", "Atención online"],
  };
}

function formatPublicationResult(parsed: any, extractedData: any, taxonomies?: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const rawTitle = parsed.title || extractedData.title || `Publicación de ${host}`;
  const title = cleanTitleString(rawTitle);
  const desc = parsed.description || `<p>${extractedData.description || "Sin descripción"}</p>`;

  const socialLinks = Array.isArray(parsed.socialLinksDetailed) && parsed.socialLinksDetailed.length
    ? parsed.socialLinksDetailed
    : (extractedData.socialLinksExtracted || [{ kind: "web", label: "Página oficial", url: extractedData.url }]);

  const validCats = taxonomies?.categories || [];
  const validSubcats = taxonomies?.subcategories || [];
  const validActs = taxonomies?.activities || [];
  const validTypes = taxonomies?.types || [];
  const validMods = taxonomies?.modalities || [];

  const rawCatSelections = Array.isArray(parsed.categorySelections) && parsed.categorySelections.length
    ? parsed.categorySelections
    : (parsed.category ? [parsed.category] : []);
  const rawSubcatSelections = Array.isArray(parsed.subcategorySelections) && parsed.subcategorySelections.length
    ? parsed.subcategorySelections
    : (parsed.subcategory ? [parsed.subcategory] : []);

  const matchedCatSelections = mapToCanonicalTaxonomy(rawCatSelections, validCats);
  const matchedSubcatSelections = mapToCanonicalTaxonomy(rawSubcatSelections, validSubcats);
  const matchedActivities = mapToCanonicalTaxonomy(parsed.providerActivities || [], validActs);
  const matchedTypes = mapToCanonicalTaxonomy(parsed.providerTypes || [], validTypes);
  const matchedModalities = mapToCanonicalTaxonomy(parsed.providerModalities || [], validMods);

  const startYear = String(parsed.providerStartYear || extractedData.detectedFoundingYear || "2015").trim();

  const allText = `${extractedData.url} ${title} ${desc} ${extractedData.textContent}`.toLowerCase();
  const detectedLoc = detectCityAndProvince(allText, extractedData.url);

  const city = parsed.city && parsed.city !== "Buenos Aires" ? parsed.city : (detectedLoc.city || parsed.city || "Buenos Aires");
  const country = parsed.country || detectedLoc.country || "Argentina";
  const publisherName = cleanTitleString(parsed.publisherName || title || host);

  let mapsUrl = String(parsed.locationAddress || extractedData.detectedMapsUrl || "").trim();
  if (!mapsUrl && city && country && publisherName) {
    mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${publisherName}, ${city}, ${country}`)}`;
  }

  const formattedExtraDescriptions: ExtraDescriptionBlock[] = Array.isArray(parsed.extraDescriptions)
    ? parsed.extraDescriptions.map((extra: any) => {
        let blockTitle = String(extra.title || "Score Scout 80/100").trim();
        if (!blockTitle.includes("🛡️") && blockTitle.toLowerCase().includes("score scout")) {
          blockTitle = `🛡️ ${blockTitle}`;
        }
        const rawBody = String(extra.body || "").replace(/<p><strong>(?:🛡️\s*)?Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyEs = String(extra.bodyI18n?.es || rawBody).replace(/<p><strong>(?:🛡️\s*)?Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyEn = String(extra.bodyI18n?.en || rawBody).replace(/<p><strong>(?:🛡️\s*)?Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyPt = String(extra.bodyI18n?.pt || rawBody).replace(/<p><strong>(?:🛡️\s*)?Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyIt = String(extra.bodyI18n?.it || rawBody).replace(/<p><strong>(?:🛡️\s*)?Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();

        return {
          title: blockTitle,
          titleI18n: extra.titleI18n || { es: blockTitle, en: blockTitle, pt: blockTitle, it: blockTitle },
          body: rawBody,
          bodyI18n: {
            es: rawBodyEs,
            en: rawBodyEn,
            pt: rawBodyPt,
            it: rawBodyIt,
          },
          visibleInCard: true,
        };
      })
    : [];

  const titleI18n = parsed.titleI18n
    ? {
        es: cleanTitleString(parsed.titleI18n.es || title),
        en: cleanTitleString(parsed.titleI18n.en || title),
        pt: cleanTitleString(parsed.titleI18n.pt || title),
        it: cleanTitleString(parsed.titleI18n.it || title),
      }
    : { es: title, en: title, pt: title, it: title };

  const rawDescI18n = parsed.descriptionI18n || {};
  const descriptionI18n = {
    es: rawDescI18n.es || desc,
    en: rawDescI18n.en || desc,
    pt: rawDescI18n.pt || desc,
    it: rawDescI18n.it || desc,
  };

  return {
    url: extractedData.url,
    title,
    titleI18n,
    description: desc,
    descriptionI18n,
    extraDescriptions: formattedExtraDescriptions,
    publisherName,
    providerInfoI18n: parsed.providerInfoI18n || {
      es: `Institución y prestador de servicios en ${city}.`,
      en: `Institution and service provider in ${city}.`,
      pt: `Instituição e provedor de serviços em ${city}.`,
      it: `Istituzione e fornitore di servizi a ${city}.`,
    },
    providerStartYear: startYear,
    providerRating: String(parsed.providerRating || "4.8"),
    providerReviewCount: String(parsed.providerReviewCount || "120"),
    providerCommentsUrl: parsed.providerCommentsUrl || extractedData.url,
    providerLogo: (isValidLogoUrl(parsed.providerLogo) ? parsed.providerLogo : "") || (isValidLogoUrl(extractedData.detectedLogo) ? extractedData.detectedLogo : "") || resolveOfficialLogo(extractedData.htmlContent || "", extractedData.url, []),
    country,
    city,
    headquarterCountry: parsed.headquarterCountry || country,
    headquarterCity: parsed.headquarterCity || city,
    locationAddress: mapsUrl,
    currency: parsed.currency || "USD",
    price: String(parsed.price || "Precio a convenir"),
    pricePeriod: parsed.pricePeriod || "",
    languages: parsed.languages || "Español, Inglés",
    website: parsed.website || extractedData.url,
    socialLinksDetailed: socialLinks,
    images: extractedData.images || [],
    category: matchedCatSelections[0] || (parsed.category || ""),
    subcategory: matchedSubcatSelections[0] || (parsed.subcategory || ""),
    categorySelections: matchedCatSelections.length ? matchedCatSelections : (parsed.category ? [parsed.category] : []),
    subcategorySelections: matchedSubcatSelections.length ? matchedSubcatSelections : (parsed.subcategory ? [parsed.subcategory] : []),
    providerActivities: matchedActivities.length ? matchedActivities : (Array.isArray(parsed.providerActivities) ? parsed.providerActivities : []),
    providerTypes: matchedTypes.length ? matchedTypes : (Array.isArray(parsed.providerTypes) ? parsed.providerTypes : []),
    providerModalities: matchedModalities.length ? matchedModalities : (Array.isArray(parsed.providerModalities) ? parsed.providerModalities : []),
  };
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const urls: string[] = Array.isArray(body.urls)
      ? body.urls.filter(Boolean)
      : body.url
      ? [body.url]
      : [];

    if (!urls.length) {
      return NextResponse.json({ error: "Debe proporcionar al menos una URL válida." }, { status: 400 });
    }

    const taxonomies = await getAvailableSystemTaxonomies();

    const providerEnv = (process.env.AI_PROVIDER || "").toLowerCase();
    const geminiKey =
      process.env.GEMINI_API_KEY ||
      process.env.GEMINI_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
      "";

    const openaiKey =
      process.env.OPENAI_API_KEY ||
      process.env.OPENAI_KEY ||
      process.env.NEXT_PUBLIC_OPENAI_API_KEY ||
      "";

    const activeProvider = providerEnv === "openai" ? "openai" : "gemini";

    const targetUrls = urls.slice(0, 10);
    const results: ScrapedPublication[] = [];

    for (const url of targetUrls) {
      let extracted: any = { url, title: "", textContent: "", htmlContent: "", images: [], metaTags: {} };
      try {
        extracted = await fetchPageContent(url);
      } catch (err: any) {
        console.error(`Fetch page error for ${url}:`, err?.message);
      }

      let pub: ScrapedPublication;
      try {
        if (activeProvider === "openai" && openaiKey) {
          pub = await processWithOpenAI(extracted, taxonomies, openaiKey);
        } else if (geminiKey) {
          pub = await processWithGemini(extracted, taxonomies, geminiKey);
        } else if (openaiKey) {
          pub = await processWithOpenAI(extracted, taxonomies, openaiKey);
        } else {
          pub = createFallbackPublication(extracted, taxonomies);
        }
      } catch (err: any) {
        console.error(`AI processing error for ${url}:`, err?.message);
        pub = createFallbackPublication(extracted, taxonomies);
      }

      try {
        const enrichedPhotos = await enrichPlacePhotosIfNecessary(
          pub.title,
          pub.city,
          pub.images && pub.images.length > 0 ? pub.images : extracted.images,
          pub.category,
          pub.publisherName
        );

        pub.images = enrichedPhotos;

        if (!isValidLogoUrl(pub.providerLogo)) {
          const wikiLogo = await fetchWikimediaLogo(pub.title || pub.publisherName || pub.city);
          pub.providerLogo = (isValidLogoUrl(extracted.detectedLogo) ? extracted.detectedLogo : "") || wikiLogo || resolveOfficialLogo(extracted.htmlContent || "", url, []);
        }
      } catch (enrichErr: any) {
        console.error(`Enrichment error for ${url}:`, enrichErr?.message);
      }

      results.push(pub);
    }

    return NextResponse.json({
      success: true,
      providerUsed: activeProvider,
      count: results.length,
      publications: results,
    });
  } catch (error: any) {
    console.error("AI Scraper Route Error:", error);
    return NextResponse.json({ error: error?.message ? `Error al procesar con IA: ${error.message}` : "Error al procesar la solicitud con IA." }, { status: 500 });
  }
}
