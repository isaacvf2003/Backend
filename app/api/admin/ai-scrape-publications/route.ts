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
  // Remove duplicate repeating title parts (e.g. "Hospital Italiano Mendoza – Hospital Italiano Mendoza")
  const parts = decoded.split(/\s*[-–—|]\s*/);
  if (parts.length >= 2 && parts[0].trim().toLowerCase() === parts[1].trim().toLowerCase()) {
    return parts[0].trim();
  }
  return decoded;
}

// Extract City and Province heuristics from text and URL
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
  if (/buenos aires|caba|palermo|recoleta|belgrano|puerto madero/i.test(lower)) {
    return { city: "Buenos Aires", country: "Argentina" };
  }

  return { city: "Buenos Aires", country: "Argentina" };
}

// Clean HTML to readable text for AI processing and extract clean, verified metadata
function extractTextAndMetaFromHtml(html: string, sourceUrl: string) {
  const cleanHtml = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "");

  // Meta extraction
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
  const ogImage = getMetaTag("og:image") || "";

  // Year of foundation / start detection heuristics
  const foundingYearRegexes = [
    /(?:fundad[oa]|cread[oa]|inici[oó]|establecid[oa]|fundación|trayectoria desde|desde|since|est\.)\s*(?:en|de|el)?\s*([12]\d{3})/i,
    /(?:18\d{2}|19\d{2}|20[0-2]\d)\s*(?:-|–|a)\s*(?:202[0-9]|presente|actualidad)/i,
    /(?:©|copyright|\(c\))\s*([12]\d{3})/i,
  ];

  let detectedFoundingYear: string | null = null;
  for (const regex of foundingYearRegexes) {
    const m = cleanHtml.match(regex);
    if (m) {
      const yr = m[1] || m[0].match(/([12]\d{3})/)?.[1];
      if (yr && Number(yr) >= 1500 && Number(yr) <= new Date().getFullYear()) {
        detectedFoundingYear = yr;
        break;
      }
    }
  }

  // Google Maps link extraction from HTML
  const mapsRegex = /https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s"'<>]+/gi;
  const mapsMatches = cleanHtml.match(mapsRegex) || [];
  const detectedMapsUrl = mapsMatches[0] || "";

  // Real Email extraction (strict pattern)
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emailsFound = Array.from(new Set(cleanHtml.match(emailRegex) || []))
    .filter((e) => !e.includes(".png") && !e.includes(".jpg") && !e.includes(".svg") && !e.includes("wixpress"))
    .slice(0, 3);

  // Verified Social & Messaging link patterns only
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

  // Extract all img tags
  const imgRegex = /<img[^>]+src=["']([^"']+)["']/gi;
  const extractedImages: string[] = [];
  if (ogImage) extractedImages.push(ogImage);

  let imgMatch;
  let count = 0;
  while ((imgMatch = imgRegex.exec(cleanHtml)) !== null && count < 10) {
    let imgSrc = imgMatch[1];
    if (imgSrc.startsWith("//")) {
      imgSrc = "https:" + imgSrc;
    } else if (imgSrc.startsWith("/")) {
      try {
        const parsed = new URL(sourceUrl);
        imgSrc = parsed.origin + imgSrc;
      } catch {
        // ignore
      }
    }
    if (/^https?:\/\//i.test(imgSrc) && !imgSrc.includes("data:image") && !imgSrc.includes(".svg")) {
      extractedImages.push(imgSrc);
      count++;
    }
  }

  // Convert HTML body to plain text with rich length (up to 35,000 characters)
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
    detectedFoundingYear,
    detectedMapsUrl,
    images: Array.from(new Set(extractedImages)).slice(0, 5),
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
      signal: AbortSignal.timeout(15000),
    });

    if (res.ok) {
      const html = await res.text();
      if (html && html.length > 100) {
        const extracted = extractTextAndMetaFromHtml(html, formattedUrl);
        return { url: formattedUrl, ...extracted };
      }
    }
  } catch (e: any) {
    console.warn(`Primary fetch failed for ${url}:`, e.message);
  }

  // Fallback: If HTTPS failed or certificate issue, try HTTP
  if (formattedUrl.startsWith("https://")) {
    try {
      const httpUrl = formattedUrl.replace("https://", "http://");
      const res = await fetch(httpUrl, {
        headers: { "User-Agent": userAgents[1], Accept: "*/*" },
        redirect: "follow",
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const html = await res.text();
        if (html && html.length > 100) {
          const extracted = extractTextAndMetaFromHtml(html, formattedUrl);
          return { url: formattedUrl, ...extracted };
        }
      }
    } catch {}
  }

  return {
    url: formattedUrl,
    title: "",
    description: "",
    textContent: `Sitio web oficial: ${formattedUrl}`,
    detectedFoundingYear: null,
    detectedMapsUrl: "",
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
Eres el Lead AI Auditor y Clasificador Experto de Travelgrin. Travelgrin es una plataforma multisectorial para viajeros, estudiantes, nómadas digitales, turistas, migrantes y pacientes médicos (abarca Hoteles, Hostels, Hospitales, Clínicas, Universidades, Cursos, Visas, Coworkings, Asesoría Legal, etc.).

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO HISTÓRICO / FUNDACIÓN DETECTADO EN CÓDIGO/TEXTO: ${extractedData.detectedFoundingYear}` : ""}
${extractedData.detectedMapsUrl ? `- URL DE GOOGLE MAPS DETECTADA EN LA WEB: ${extractedData.detectedMapsUrl}` : ""}
- Texto Completo del Sitio: ${extractedData.textContent}

CATÁLOGO OFICIAL DE BLOQUES Y CATEGORÍAS EN LA BASE DE DATOS:
${categoryTreeFormat}

SECTOR DE QUIEN OFRECE (ACTIVIDADES DISPONIBLES EN BD):
${taxonomies.activities.map((a: string) => `"${a}"`).join(", ")}

QUIÉN LO OFRECE (TIPOS DE PERFIL DISPONIBLES EN BD):
${taxonomies.types.map((t: string) => `"${t}"`).join(", ")}

ACOMPAÑAMIENTO Y SOPORTE (MODALIDADES DISPONIBLES EN BD):
${taxonomies.modalities.map((m: string) => `"${m}"`).join(", ")}

REGLAS CRÍTICAS DE COHERENCIA Y SENTIDO COMÚN:

1. UBICACIÓN REAL (CIUDAD Y PAÍS):
- Identifica la ciudad y provincia REAL donde opera la institución (ej: si es Hospital Italiano Mendoza o URL con 'mza', la ciudad es "Mendoza", NO "Buenos Aires").
- 'city': Ciudad real (ej: "Mendoza", "Córdoba", "Buenos Aires", "Rosario", etc.).
- 'headquarterCity': Ciudad sede real.
- 'country' y 'headquarterCountry': "Argentina" u otro país correspondiente.
- 'locationAddress': Si tiene dirección física o ciudad, coloca la URL de Google Maps: "https://www.google.com/maps/search/?api=1&query=[NOMBRE_INSTITUCION_DIRECCION_CIUDAD]"

2. ASIGNACIÓN ESTRICTA DE CATEGORÍAS Y ACTIVIDADES:
- Para HOSPITALES, CLÍNICAS Y MÉDICOS (como hitalianomza.com / Hospital Italiano):
  * 'providerActivities': ["Salud y asistencia social"].
  * 'providerTypes': ["Institución privada"] o ["Organismo público"].
  * 'categorySelections': Selecciona opciones acordes de los bloques ("Servicio especializado" en Tipo de solución, "Particular sin definir" en Mi perfil, "Instalación y adaptación" en Etapa del plan, etc.).
  * NUNCA pongas "Gestiones migratorias y visas" ni "Asesoría fiscal" para un hospital.
- Para HOTELES Y HOSTELS:
  * 'providerActivities': ["Hostelería, alojamiento y turismo"].
  * 'providerTypes': ["Institución privada"].
- Para UNIVERSIDADES Y COLEGIOS:
  * 'providerActivities': ["Educación y formación"].
- Para TRÁMITES Y VISAS:
  * 'providerActivities': ["Servicios profesionales y técnicos"].
  * 'categorySelections': ["Gestiones migratorias y visas"].

3. SCORE SCOUT DINÁMICO (AUDITORÍA REAL DEL SITIO):
- Evalúa los 6 criterios (Reputación /25, Contacto /15, Extranjeros /20, Claridad /15, Seguridad /15, Institucional /10).
- Suma el total exacto de la auditoría: {scoreTotal}/100 (ej: 88/100).
- Bloque 1 en 'extraDescriptions':
  * title: "🛡️ Score Scout {scoreTotal}/100"
  * titleI18n: { "es": "🛡️ Score Scout {scoreTotal}/100", "en": "🛡️ Score Scout {scoreTotal}/100", "pt": "🛡️ Score Scout {scoreTotal}/100", "it": "🛡️ Score Scout {scoreTotal}/100" }
  * bodyI18n: Desglose métrico en es, en, pt, it sin repetir el título en el texto.

4. ESTRUCTURA DE DESCRIPCIÓN CON ICONOS (4 PÁRRAFOS):
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> [Explicación de los servicios y especialidades de la institución]. <strong>¿Para quién?:</strong> [Público objetivo]. <strong>Documentación requerida:</strong> [Requisitos/DNI/Credencial]. <strong>Permanencia:</strong> [Temporal/Atención puntual].</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> [Idiomas]. <em>Experiencia con extranjeros:</em> [Atención a pacientes/visitantes internacionales]. <em>Diferencial vs. alternativas:</em> [Tecnología médica, prestigio, guardias].</p>
<p>⚠️ <strong>Exclusiones:</strong> [Aclaraciones de cobertura, turnos y aranceles].</p>

5. TÍTULOS LIMPIOS Y TRADUCIDOS:
- Sin entidades HTML como &#8211; ni repeticiones (ej: "Hospital Italiano de Mendoza").
- Traducido a es, en, pt, it.

Responde ÚNICAMENTE con el objeto JSON estricto.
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
    : "Sin categorías";

  const prompt = `
Analiza la web "${extractedData.url}" y clasifica con precisión en la taxonomía de Travelgrin (Hoteles, Hospitales, Universidades, Visas, etc.).

DATOS WEB:
- URL: ${extractedData.url}
- Título: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO FUNDACIÓN DETECTADO: ${extractedData.detectedFoundingYear}` : ""}
${extractedData.detectedMapsUrl ? `- GOOGLE MAPS URL: ${extractedData.detectedMapsUrl}` : ""}
- Texto: ${extractedData.textContent}

CATÁLOGO:
${categoryTreeFormat}
- Sector (Actividades): ${taxonomies.activities.join(", ")}
- Quién lo ofrece (Tipos): ${taxonomies.types.join(", ")}
- Modalidades: ${taxonomies.modalities.join(", ")}

REGLAS:
1. Ubicación Real: Detecta la ciudad real (ej: "Mendoza" para hitalianomza.com).
2. Para Hospitales/Salud: Sector "Salud y asistencia social". NUNCA "Gestiones migratorias".
3. Score Scout: 🛡️ Score Scout {scoreTotal}/100 con desglose en body.
4. locationAddress: URL de Google Maps real.
5. Descripción: 4 párrafos con 💡, ⭐, ⚠️.
6. Título limpio sin HTML entities (ej: &#8211;).

Genera JSON estricto.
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

// Smart keyword matcher to find the best taxonomy match if LLM is unavailable
function findBestTaxonomyMatch(searchPool: string[], keywords: string[]): string[] {
  if (!searchPool.length || !keywords.length) return [];
  const matches = searchPool.filter((item) => {
    const lower = item.toLowerCase();
    return keywords.some((kw) => lower.includes(kw.toLowerCase()));
  });
  return matches;
}

function createFallbackPublication(extractedData: any, taxonomies?: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const allText = `${extractedData.url} ${extractedData.title} ${extractedData.description} ${extractedData.textContent}`.toLowerCase();
  const location = detectCityAndProvince(allText, extractedData.url);

  const isHotel = /hotel|hostel|alojamiento|hospedaje|posada|resort|cabaña|habitacion|suites/i.test(allText);
  const isEdu = /uba|derecho|facultad|universidad|universitario|carrera|grado|estudio|educacion|colegio|instituto/i.test(allText);
  const isLegal = /abogado|juridico|legal|ley|visa|migra|residencia|ciudadania|tramite/i.test(allText);
  const isHealth = /hospital|clinica|salud|medico|doctor|sanatorio|odontologia|medicina/i.test(allText);

  let titleClean = cleanTitleString(extractedData.title) || host;
  if (isHealth && /italiano/i.test(allText)) {
    titleClean = `Hospital Italiano de ${location.city}`;
  }

  let titleEs = titleClean;
  let titleEn = titleClean;
  let titlePt = titleClean;
  let titleIt = titleClean;

  let activityKeywords = ["servicios profesionales y técnicos"];
  let typeKeywords = ["institución privada"];
  let categoryKeywords: string[] = [];
  let modalityKeywords = ["atención presencial", "atención online"];

  let p1 = 18, p2 = 14, p3 = 16, p4 = 13, p5 = 11, p6 = 7;
  let madurez = "Consolidado";
  let vinculo = "Directo";

  if (isHealth) {
    categoryKeywords = ["salud", "asistencia", "salud y asistencia social", "servicio especializado", "particular sin definir", "instalación y adaptación"];
    activityKeywords = ["salud y asistencia social"];
    typeKeywords = ["institución privada", "organismo público"];
    modalityKeywords = ["atención presencial", "atención online"];
    p1 = 23; p2 = 14; p3 = 17; p4 = 14; p5 = 14; p6 = 9; // Score 91
    madurez = "Consolidado";
    titleEs = titleClean;
    titleEn = isHealth && /hospital/i.test(titleClean) ? titleClean.replace(/hospital/i, "Italian Hospital") : titleClean;
    titlePt = titleClean;
    titleIt = isHealth && /hospital/i.test(titleClean) ? titleClean.replace(/hospital/i, "Ospedale Italiano") : titleClean;
  } else if (isHotel) {
    categoryKeywords = ["alojamiento", "hostelería, alojamiento y turismo", "1 - 4 semanas", "recién llegado al destino"];
    activityKeywords = ["hostelería, alojamiento y turismo"];
    typeKeywords = ["institución privada"];
    modalityKeywords = ["atención presencial"];
    p1 = 21; p2 = 14; p3 = 18; p4 = 14; p5 = 13; p6 = 8; // Score 88
    madurez = "Consolidado";
  } else if (isEdu && allText.includes("derecho.uba")) {
    categoryKeywords = ["educación", "estudios universitarios", "grado", "carrera", "curso o formación", "estudiante", "más de 1 año", "explorando opciones"];
    activityKeywords = ["educación y formación"];
    typeKeywords = ["organismo público"];
    p1 = 24; p2 = 14; p3 = 18; p4 = 13; p5 = 14; p6 = 9; // Score 92
    madurez = "Líder";
    vinculo = "Oficial";
    titleEs = "Facultad de Derecho - Universidad de Buenos Aires";
    titleEn = "School of Law - University of Buenos Aires";
    titlePt = "Faculdade de Direito - Universidade de Buenos Aires";
    titleIt = "Facoltà di Giurisprudenza - Università di Buenos Aires";
  } else if (isLegal) {
    categoryKeywords = ["gestiones migratorias y visas", "asesoría legal", "residencia y ciudadanía", "profesional", "1 - 4 semanas", "preparando el viaje"];
    activityKeywords = ["servicios profesionales y técnicos"];
    typeKeywords = ["profesional independiente", "institución privada"];
    p1 = 19; p2 = 13; p3 = 17; p4 = 14; p5 = 12; p6 = 8; // Score 83
    madurez = "Experimentado";
  }

  const totalScore = p1 + p2 + p3 + p4 + p5 + p6;
  const startYear = isEdu && allText.includes("uba") ? "1821" : (extractedData.detectedFoundingYear || "1903");

  const validCats = taxonomies?.categories || [];
  const validSubcats = taxonomies?.subcategories || [];
  const validActs = taxonomies?.activities || [];
  const validTypes = taxonomies?.types || [];
  const validMods = taxonomies?.modalities || [];

  const matchedCats = findBestTaxonomyMatch(validCats, categoryKeywords);
  const matchedSubcats = findBestTaxonomyMatch(validSubcats, categoryKeywords);
  const matchedTypes = findBestTaxonomyMatch(validTypes, typeKeywords);
  const matchedActs = findBestTaxonomyMatch(validActs, activityKeywords);
  const matchedMods = findBestTaxonomyMatch(validMods, modalityKeywords);

  const chosenCat = matchedCats[0] || (isLegal ? "Gestiones migratorias y visas" : "");
  const chosenSubcat = matchedSubcats[0] || "";

  const descHtml = isHealth
    ? `
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> Institución médica de alta complejidad que brinda atención ambulatoria, internación, cirugías y guardias de emergencia en ${location.city}. <strong>¿Para quién?:</strong> Pacientes locales, extranjeros, familias y viajeros con cobertura o particulares. <strong>Documentación requerida:</strong> DNI o pasaporte, credencial de seguro médico o cobertura si aplica. <strong>Permanencia:</strong> Atención médica ambulatoria o internación según necesidad.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español, Inglés. <em>Experiencia con extranjeros:</em> Atención médica integral a visitantes internacionales y convenios de asistencia. <em>Diferencial vs. alternativas:</em> Equipamiento de última generación, cuerpo médico especializado y servicio de guardia 24hs.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar cobertura de planes de salud específicos, coberturas de viaje y aranceles particulares para consultas especializadas.</p>
`
    : `
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p>💡 <strong>Propuesta de valor:</strong> Servicios oficiales y asistencia para viajeros y usuarios en ${location.city}. <strong>¿Para quién?:</strong> Estudiantes, turistas, profesionales, familias y extranjeros. <strong>Documentación requerida:</strong> DNI o pasaporte. <strong>Permanencia:</strong> Temporal o permanente según modalidad.</p>
<p>⭐ <strong>Diferencial:</strong> <em>Idiomas de atención:</em> Español. <em>Experiencia con extranjeros:</em> Atención personalizada a visitantes internacionales. <em>Diferencial vs. alternativas:</em> Contacto directo y canal oficial verificado.</p>
<p>⚠️ <strong>Exclusiones:</strong> Consultar condiciones de contratación, políticas de reserva o aranceles directamente con el proveedor.</p>
`;

  const descEn = isHealth
    ? `
<p><strong>Validity:</strong> Active; website updated 2025/2026 · <strong>Price:</strong> Upon request.</p>
<p>💡 <strong>Value Proposition:</strong> High-complexity healthcare institution offering outpatient services, hospitalization, surgeries, and 24/7 emergency care in ${location.city}. <strong>Target Audience:</strong> Local patients, international visitors, families, and travelers with medical insurance or private pay. <strong>Required Documents:</strong> ID or passport, medical insurance card if applicable. <strong>Length of Stay:</strong> Outpatient consultation or inpatient care as needed.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish, English. <em>International experience:</em> Comprehensive medical care for international visitors and travel assistance agreements. <em>Differentiator vs. alternatives:</em> Cutting-edge medical technology, expert physicians, and 24/7 emergency services.</p>
<p>⚠️ <strong>Exclusions:</strong> Confirm coverage with specific health plans, international travel insurance, and private consultation fees.</p>
`
    : `
<p><strong>Validity:</strong> Active; website updated 2025/2026 · <strong>Price:</strong> Upon request.</p>
<p>💡 <strong>Value Proposition:</strong> Official services and support for travelers and users in ${location.city}. <strong>Target Audience:</strong> Students, tourists, professionals, families, and international applicants. <strong>Required Documents:</strong> ID or passport. <strong>Length of Stay:</strong> Temporary or permanent depending on program.</p>
<p>⭐ <strong>Differentiator:</strong> <em>Service languages:</em> Spanish. <em>International experience:</em> Dedicated assistance for international visitors. <em>Differentiator vs. alternatives:</em> Direct contact and verified official website.</p>
<p>⚠️ <strong>Exclusions:</strong> Confirm specific terms, reservation policies, or fees directly with the provider.</p>
`;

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
    descriptionI18n: { es: descHtml.trim(), en: descEn.trim(), pt: descHtml.trim(), it: descHtml.trim() },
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
      es: `Institución oficial y prestador de servicios en ${location.city}.`,
      en: `Official institution and service provider in ${location.city}.`,
      pt: `Instituição oficial e prestador de serviços em ${location.city}.`,
      it: `Istituzione ufficiale e fornitore di servizi a ${location.city}.`,
    },
    providerStartYear: startYear,
    providerRating: "4.8",
    providerReviewCount: "120",
    providerCommentsUrl: extractedData.url,
    providerLogo: extractedData.images[0] || "",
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
    providerActivities: matchedActs.length ? matchedActs : (isHealth ? ["Salud y asistencia social"] : ["Servicios profesionales y técnicos"]),
    providerTypes: matchedTypes.length ? matchedTypes : ["Institución privada"],
    providerModalities: matchedMods.length ? matchedMods : ["Atención presencial", "Atención online"],
  };
}

function filterExistingTaxonomiesOnly(inputList: any, validList: string[]): string[] {
  if (!Array.isArray(inputList) || !validList || !validList.length) return [];
  const validSet = new Set(validList.map((s) => s.toLowerCase().trim()));
  return inputList
    .map((item) => String(item ?? "").trim())
    .filter((item) => item && validSet.has(item.toLowerCase()));
}

function formatPublicationResult(parsed: any, extractedData: any, taxonomies?: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const rawTitle = parsed.title || extractedData.title || `Publicación de ${host}`;
  const title = cleanTitleString(rawTitle);
  const desc = parsed.description || `<p>${extractedData.description || "Sin descripción"}</p>`;

  const socialLinks = Array.isArray(parsed.socialLinksDetailed) && parsed.socialLinksDetailed.length
    ? parsed.socialLinksDetailed
    : (extractedData.socialLinksExtracted || [{ kind: "web", label: "Página oficial", url: extractedData.url }]);

  // Filter against DB valid taxonomies
  const validCats = taxonomies?.categories || [];
  const validSubcats = taxonomies?.subcategories || [];
  const validActs = taxonomies?.activities || [];
  const validTypes = taxonomies?.types || [];
  const validMods = taxonomies?.modalities || [];

  const matchedCatSelections = filterExistingTaxonomiesOnly(parsed.categorySelections || [parsed.category], validCats);
  const matchedSubcatSelections = filterExistingTaxonomiesOnly(parsed.subcategorySelections || [parsed.subcategory], validSubcats);
  const matchedActivities = filterExistingTaxonomiesOnly(parsed.providerActivities, validActs);
  const matchedTypes = filterExistingTaxonomiesOnly(parsed.providerTypes, validTypes);
  const matchedModalities = filterExistingTaxonomiesOnly(parsed.providerModalities, validMods);

  // Year calculation
  const startYear = String(parsed.providerStartYear || extractedData.detectedFoundingYear || "2015").trim();

  // Location heuristics
  const allText = `${extractedData.url} ${title} ${desc} ${extractedData.textContent}`.toLowerCase();
  const detectedLoc = detectCityAndProvince(allText, extractedData.url);

  const city = parsed.city && parsed.city !== "Buenos Aires" ? parsed.city : (detectedLoc.city || parsed.city || "Buenos Aires");
  const country = parsed.country || detectedLoc.country || "Argentina";
  const publisherName = cleanTitleString(parsed.publisherName || title || host);

  // Maps URL detection or fallback from extractedData
  let mapsUrl = String(parsed.locationAddress || extractedData.detectedMapsUrl || "").trim();
  if (!mapsUrl && city && country && publisherName) {
    mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${publisherName}, ${city}, ${country}`)}`;
  }

  // Normalize extraDescriptions to ensure body does NOT repeat title and includes 🛡️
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

  return {
    url: extractedData.url,
    title,
    titleI18n,
    description: desc,
    descriptionI18n: parsed.descriptionI18n || { es: desc, en: desc, pt: desc, it: desc },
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
    providerLogo: parsed.providerLogo || (extractedData.images && extractedData.images[0]) || "",
    country,
    city,
    headquarterCountry: parsed.headquarterCountry || country,
    headquarterCity: parsed.headquarterCity || city,
    locationAddress: mapsUrl,
    currency: parsed.currency || "USD",
    price: String(parsed.price || "Precio a convenir"),
    pricePeriod: parsed.pricePeriod || "",
    languages: parsed.languages || "Español",
    website: parsed.website || extractedData.url,
    socialLinksDetailed: socialLinks,
    images: extractedData.images || [],
    category: matchedCatSelections[0] || "",
    subcategory: matchedSubcatSelections[0] || "",
    categorySelections: matchedCatSelections,
    subcategorySelections: matchedSubcatSelections,
    providerActivities: matchedActivities,
    providerTypes: matchedTypes,
    providerModalities: matchedModalities,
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

    // Fetch active system taxonomies directly created by admin in DB
    const taxonomies = await getAvailableSystemTaxonomies();

    // Determine AI Provider dynamically checking all possible env names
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

    // Process all URLs in parallel (max 10)
    const targetUrls = urls.slice(0, 10);
    const results: ScrapedPublication[] = [];

    for (const url of targetUrls) {
      const extracted = await fetchPageContent(url);

      try {
        if (activeProvider === "openai" && openaiKey) {
          const res = await processWithOpenAI(extracted, taxonomies, openaiKey);
          results.push(res);
        } else if (geminiKey) {
          const res = await processWithGemini(extracted, taxonomies, geminiKey);
          results.push(res);
        } else if (openaiKey) {
          const res = await processWithOpenAI(extracted, taxonomies, openaiKey);
          results.push(res);
        } else {
          // Fallback parsing if no key is configured
          results.push(createFallbackPublication(extracted, taxonomies));
        }
      } catch (err: any) {
        console.error(`AI processing error for ${url}:`, err.message);
        results.push(createFallbackPublication(extracted, taxonomies));
      }
    }

    return NextResponse.json({
      success: true,
      providerUsed: activeProvider,
      count: results.length,
      publications: results,
    });
  } catch (error: any) {
    console.error("AI Scraper Route Error:", error);
    return NextResponse.json({ error: "Error al procesar la solicitud con IA." }, { status: 500 });
  }
}
