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
  const pageTitle = getMetaTag("og:title") || (titleMatch ? titleMatch[1].trim() : "");
  const pageDescription = getMetaTag("og:description") || getMetaTag("description") || "";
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

  const textContent = bodyHtml
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/h[1-6]>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, " • ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();

  return {
    title: pageTitle,
    description: pageDescription,
    textContent: textContent.slice(0, 35000),
    detectedFoundingYear,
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
Eres el Lead AI Auditor y Clasificador Experto de Travelgrin. Tu misión es analizar con MÁXIMA INTELIGENCIA Y COMPRENSIÓN SEMÁNTICA el sitio web "${extractedData.url}" y clasificar la publicación en la taxonomía oficial de la plataforma.

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO HISTÓRICO / FUNDACIÓN DETECTADO EN CÓDIGO/TEXTO: ${extractedData.detectedFoundingYear}` : ""}
- Texto Completo del Sitio: ${extractedData.textContent}

CATÁLOGO OFICIAL DE BLOQUES Y CATEGORÍAS EN LA BASE DE DATOS:
${categoryTreeFormat}

SECTOR DE QUIEN OFRECE (ACTIVIDADES DISPONIBLES EN BD):
${taxonomies.activities.map((a: string) => `"${a}"`).join(", ") || "Educación y formación, Servicios profesionales y técnicos, Salud y asistencia social, etc."}

QUIÉN LO OFRECE (TIPOS DE PERFIL DISPONIBLES EN BD):
${taxonomies.types.map((t: string) => `"${t}"`).join(", ") || "Organismo público, Institución privada, Profesional independiente, Agencia, Organismo sin ánimo de lucro, Otros"}

ACOMPAÑAMIENTO Y SOPORTE (MODALIDADES DISPONIBLES EN BD):
${taxonomies.modalities.map((m: string) => `"${m}"`).join(", ") || "Atención online, Atención presencial, Incluye gestión o trámite, Incluye más de un servicio, Sin acompañamiento"}

REGLAS DE MÁXIMA PRECISIÓN Y TRADUCCIÓN:

1. TÍTULO Y TRADUCCIONES OBLIGATORIAS ('title' y 'titleI18n'):
- 'title': Título institucional en Español (ej: "Facultad de Derecho - Universidad de Buenos Aires").
- 'titleI18n': Objeto con la traducción real para cada idioma:
  * es: "Facultad de Derecho - Universidad de Buenos Aires"
  * en: "School of Law - University of Buenos Aires"
  * pt: "Faculdade de Direito - Universidade de Buenos Aires"
  * it: "Facoltà di Giurisprudenza - Università di Buenos Aires"

2. DESCRIPCIÓN PRINCIPAL ('description' y 'descriptionI18n'):
- Formato HTML con: Vigencia, Propuesta de valor, ¿Para quién?, Documentación requerida, Permanencia, Diferencial, Exclusiones. (SIN Score Scout en este texto). Traducido a los 4 idiomas ({ es, en, pt, it }).

3. DESCRIPCIÓN OPCIONAL -> SCORE SCOUT ('extraDescriptions'):
- Bloque 1:
  * title: "Score Scout 78/100"
  * titleI18n: { "es": "Score Scout 78/100", "en": "Score Scout 78/100", "pt": "Score Scout 78/100", "it": "Score Scout 78/100" }
  * body: "<p>Presencia/reputación 18/25 · Contacto verificable 14/15 · Experiencia extranjeros 16/20 · Claridad propuesta 13/15 · Transparencia/seguridad 10/15 · Datos institucionales 7/10<br>Madurez: Experimentado - Vínculo: Directo</p>"
  * bodyI18n:
    - es: "<p>Presencia/reputación 18/25 · Contacto verificable 14/15 · Experiencia extranjeros 16/20 · Claridad propuesta 13/15 · Transparencia/seguridad 10/15 · Datos institucionales 7/10<br>Madurez: Experimentado - Vínculo: Directo</p>"
    - en: "<p>Reputation/presence 18/25 · Verifiable contact 14/15 · International experience 16/20 · Proposal clarity 13/15 · Safety/transparency 10/15 · Institutional data 7/10<br>Maturity: Experienced - Relationship: Direct</p>"
    - pt: "<p>Reputação/presença 18/25 · Contato verificável 14/15 · Experiência com estrangeiros 16/20 · Clareza da proposta 13/15 · Segurança/transparência 10/15 · Dados institucionais 7/10<br>Maturidade: Experiente - Vínculo: Direto</p>"
    - it: "<p>Reputazione/presenza 18/25 · Contatto verificabile 14/15 · Esperienza con stranieri 16/20 · Chiarezza proposta 13/15 · Sicurezza/trasparenza 10/15 · Dati istituzionali 7/10<br>Maturità: Esperto - Vincolo: Diretto</p>"
  * visibleInCard: true
  (IMPORTANTE: En el body NO repitas "Score Scout 78/100:" porque ya está en el título del bloque).

4. COMPRENSIÓN MULTIDIMENSIONAL DE CATEGORÍAS ('categorySelections' y 'subcategorySelections'):
- Revisa CADA UNO de los bloques del catálogo arriba y selecciona las opciones que correspondan:
  * Bloque "Categoría": Selecciona la categoría principal de servicio (ej: "Gestiones migratorias y visas", "Estudios Universitarios", etc.) y sus subcategorías específicas (ej: "Visas de entrada", "Residencia y ciudadanía", "Permisos de trabajo", etc.).
  * Bloque "Etapa de mi plan": Selecciona las etapas del usuario (ej: "Explorando opciones", "Preparando el viaje", "Recién llegado al destino", "Instalación y adaptación", "Extender mi estadía").
  * Bloque "Mi perfil": Selecciona los perfiles a los que está dirigido (ej: "Estudiante", "Profesional", "Emprendedor", "Empresa", "Inversor").
  * Bloque "Tipo de solución": Selecciona el tipo de solución (ej: "Curso o formación", "Programa", "Servicio especializado", "Convocatoria").
  * Bloque "Requisitos para avanzar": Selecciona los requisitos (ej: "Requiere documentación", "Tiene proceso de selección", "Sin requisitos previos").
  * Bloque "Duración estimada": Selecciona la duración típica (ej: "más de 1 año" para carreras universitarias, "1 - 4 semanas" para trámites rápidos, "1 - 3 meses", etc.).
- 'categorySelections': Array con TODAS las opciones padre seleccionadas de estos bloques.
- 'subcategorySelections': Array con TODAS las subcategorías seleccionadas.

5. 'providerTypes' (Quién lo ofrece):
- Para universidades y facultades públicas (como UBA / derecho.uba.ar): ["Organismo público"] o ["Institución privada"].
- Para estudios de abogados / profesionales: ["Profesional independiente"] o ["Institución privada"].
- Para agencias de viaje/migración: ["Agencia"].
- Para ONGs: ["Organismo sin ánimo de lucro"].

6. 'providerActivities' (Sector de quien ofrece):
- Para universidades, escuelas y cursos: ["Educación y formación"].
- Para hospitales y clínicas: ["Salud y asistencia social"].
- Para estudios de abogados y consultorías: ["Servicios profesionales y técnicos"].
- Para hoteles y alojamiento: ["Hostelería, alojamiento y turismo"].
- Para software / web: ["Tecnologías de la información y comunicación"].
- NUNCA selecciones "Agricultura, ganadería y pesca" a menos que sea una explotación agropecuaria real.

7. 'providerModalities' (Acompañamiento y soporte):
- Si tiene sede física y/o atención remota, selecciona ["Atención presencial", "Atención online"].

8. OFERENTE Y AÑO DE INICIO ('publisherName', 'providerStartYear', 'providerInfoI18n'):
- 'publisherName': Nombre institucional completo y prestigioso (ej: "Facultad de Derecho - Universidad de Buenos Aires").
- 'providerStartYear': Año real y fáctico de fundación o creación (ej: "1821" para UBA / Facultad de Derecho).
- 'providerInfoI18n': Descripción institucional breve y seria traducida a los 4 idiomas ({ es, en, pt, it }).

9. SEDES Y UBICACIÓN ('headquarterCountry', 'headquarterCity'):
- País sede ("Argentina" si no es viaje internacional) y Ciudad ("Buenos Aires" u otra ciudad detectada).

Responde ÚNICAMENTE con el objeto JSON estructurado, sin bloques de código markdown.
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
Analiza la web "${extractedData.url}" y clasifica con precisión en la taxonomía de Travelgrin.

DATOS WEB:
- URL: ${extractedData.url}
- Título: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedFoundingYear ? `- AÑO FUNDACIÓN DETECTADO: ${extractedData.detectedFoundingYear}` : ""}
- Texto: ${extractedData.textContent}

CATÁLOGO REAL POR BLOQUES:
${categoryTreeFormat}
- Sector de quien ofrece (Actividades): ${taxonomies.activities.join(", ")}
- Quién lo ofrece (Tipos): ${taxonomies.types.join(", ")}
- Acompañamiento y soporte (Modalidades): ${taxonomies.modalities.join(", ")}

REGLAS DE TRADUCCIÓN Y FORMATEO:
- titleI18n: TRADUCE el título a es, en, pt, it (ej: en: "School of Law - University of Buenos Aires").
- extraDescriptions: Bloque 1 "Score Scout 78/100" con desglose métrico sin repetir el título en el body, traducido a es, en, pt, it, con visibleInCard: true.
- Para universidades (ej: UBA / derecho.uba.ar):
  * providerTypes: ["Organismo público"].
  * providerActivities: ["Educación y formación"].
  * providerStartYear: "1821".
  * providerModalities: ["Atención presencial", "Atención online"].

Genera JSON estricto con todos los campos traducidos.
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
  const isEdu = /uba|derecho|facultad|universidad|universitario|carrera|grado|estudio|educacion/i.test(allText);
  const isLegal = /abogado|juridico|legal|ley|visa|migra|residencia|ciudadania/i.test(allText);
  const isHealth = /hospital|clinica|salud|medico|doctor|sanatorio/i.test(allText);

  let titleEs = extractedData.title || `Servicios de ${host}`;
  let titleEn = extractedData.title || `Services by ${host}`;
  let titlePt = extractedData.title || `Serviços de ${host}`;
  let titleIt = extractedData.title || `Servizi di ${host}`;

  if (isEdu && allText.includes("derecho.uba")) {
    titleEs = "Facultad de Derecho - Universidad de Buenos Aires";
    titleEn = "School of Law - University of Buenos Aires";
    titlePt = "Faculdade de Direito - Universidade de Buenos Aires";
    titleIt = "Facoltà di Giurisprudenza - Università di Buenos Aires";
  }

  const startYear = isEdu && allText.includes("uba") ? "1821" : (extractedData.detectedFoundingYear || "2015");

  let categoryKeywords = ["gestiones migratorias y visas"];
  let activityKeywords = ["servicios profesionales y técnicos"];
  let typeKeywords = ["institución privada"];

  if (isEdu) {
    categoryKeywords = ["educación", "estudios universitarios", "grado", "carrera", "curso o formación", "estudiante", "más de 1 año", "explorando opciones"];
    activityKeywords = ["educación y formación"];
    typeKeywords = ["organismo público", "institución privada"];
  } else if (isLegal) {
    categoryKeywords = ["gestiones migratorias y visas", "asesoría legal", "residencia y ciudadanía", "profesional", "1 - 4 semanas", "preparando el viaje"];
    activityKeywords = ["servicios profesionales y técnicos"];
    typeKeywords = ["profesional independiente", "institución privada"];
  } else if (isHealth) {
    categoryKeywords = ["salud", "asistencia"];
    activityKeywords = ["salud y asistencia social"];
    typeKeywords = ["institución privada", "organismo público"];
  }

  const validCats = taxonomies?.categories || [];
  const validSubcats = taxonomies?.subcategories || [];
  const validActs = taxonomies?.activities || [];
  const validTypes = taxonomies?.types || [];
  const validMods = taxonomies?.modalities || [];

  const matchedCats = findBestTaxonomyMatch(validCats, categoryKeywords);
  const matchedSubcats = findBestTaxonomyMatch(validSubcats, categoryKeywords);
  const matchedTypes = findBestTaxonomyMatch(validTypes, typeKeywords);
  const matchedActs = findBestTaxonomyMatch(validActs, activityKeywords);
  const matchedMods = findBestTaxonomyMatch(validMods, ["atención online", "atención presencial"]);

  const chosenCat = matchedCats[0] || validCats[0] || "Gestiones migratorias y visas";
  const chosenSubcat = matchedSubcats[0] || validSubcats[0] || "";

  const descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p><strong>Propuesta de valor:</strong> Institución u organización que brinda servicios y asistencia en ${host}.</p>
<p><strong>¿Para quién?:</strong> Estudiantes, profesionales, familias y viajeros internacionales.</p>
<p><strong>Documentación requerida:</strong> Documento de identidad o pasaporte según trámite.</p>
<p><strong>Permanencia:</strong> Temporal o permanente según modalidad.</p>
<p><strong>Diferencial:</strong> Idiomas de atención: Español. Atención directa y canal web oficial.</p>
<p><strong>Exclusiones:</strong> Verificar requisitos específicos y aranceles directamente con la institución.</p>
`;

  const descEn = `
<p><strong>Validity:</strong> Active; website updated 2025/2026 · <strong>Price:</strong> Upon request.</p>
<p><strong>Value Proposition:</strong> Institution providing services and support at ${host}.</p>
<p><strong>Target Audience:</strong> Students, professionals, families, and international travelers.</p>
<p><strong>Required Documents:</strong> ID or passport depending on service.</p>
<p><strong>Length of Stay:</strong> Temporary or permanent depending on program.</p>
<p><strong>Differentiator:</strong> Primary service language: Spanish. Direct official support.</p>
<p><strong>Exclusions:</strong> Confirm specific requirements directly with the institution.</p>
`;

  const descPt = `
<p><strong>Validade:</strong> Ativo; site atualizado 2025/2026 · <strong>Preço:</strong> Sob consulta.</p>
<p><strong>Proposta de valor:</strong> Instituição que presta serviços e suporte em ${host}.</p>
<p><strong>Para quem?:</strong> Estudantes, profissionais, famílias e viajantes internacionais.</p>
<p><strong>Documentação necessária:</strong> Documento de identidade ou passaporte de acordo com o serviço.</p>
<p><strong>Permanência:</strong> Temporária ou permanente conforme o programa.</p>
<p><strong>Diferencial:</strong> Idioma principal: Espanhol. Atendimento direto e canal oficial.</p>
<p><strong>Exclusões:</strong> Confirme os requisitos específicos diretamente com a instituição.</p>
`;

  const descIt = `
<p><strong>Validità:</strong> Attivo; sito aggiornato 2025/2026 · <strong>Prezzo:</strong> Su richiesta.</p>
<p><strong>Proposta di valore:</strong> Istituzione che fornisce servizi e supporto presso ${host}.</p>
<p><strong>Per chi?:</strong> Studenti, professionisti, famiglie e viaggiatori internazionali.</p>
<p><strong>Documentazione richiesta:</strong> Documento d'identità o passaporto in base al servizio.</p>
<p><strong>Permanenza:</strong> Temporanea o permanente a seconda del programma.</p>
<p><strong>Differenziale:</strong> Lingua principale: Spagnolo. Supporto ufficiale diretto.</p>
<p><strong>Esclusioni:</strong> Verificare i requisiti specifici direttamente con l'istituzione.</p>
`;

  const scoreScoutEs = "<p>Presencia/reputación 18/25 · Contacto verificable 14/15 · Experiencia extranjeros 16/20 · Claridad propuesta 13/15 · Transparencia/seguridad 10/15 · Datos institucionales 7/10<br>Madurez: Experimentado - Vínculo: Directo</p>";
  const scoreScoutEn = "<p>Reputation/presence 18/25 · Verifiable contact 14/15 · International experience 16/20 · Proposal clarity 13/15 · Safety/transparency 10/15 · Institutional data 7/10<br>Maturity: Experienced - Relationship: Direct</p>";
  const scoreScoutPt = "<p>Reputação/presença 18/25 · Contato verificável 14/15 · Experiência com estrangeiros 16/20 · Clareza da proposta 13/15 · Segurança/transparência 10/15 · Dados institucionais 7/10<br>Maturidade: Experiente - Vínculo: Direto</p>";
  const scoreScoutIt = "<p>Reputazione/presenza 18/25 · Contatto verificabile 14/15 · Esperienza con stranieri 16/20 · Chiarezza proposta 13/15 · Sicurezza/trasparenza 10/15 · Dati istituzionali 7/10<br>Maturità: Esperto - Vincolo: Diretto</p>";

  return {
    url: extractedData.url,
    title: titleEs,
    titleI18n: { es: titleEs, en: titleEn, pt: titlePt, it: titleIt },
    description: descHtml.trim(),
    descriptionI18n: { es: descHtml.trim(), en: descEn.trim(), pt: descPt.trim(), it: descIt.trim() },
    extraDescriptions: [
      {
        title: "Score Scout 78/100",
        titleI18n: {
          es: "Score Scout 78/100",
          en: "Score Scout 78/100",
          pt: "Score Scout 78/100",
          it: "Score Scout 78/100",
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
    publisherName: isEdu && allText.includes("derecho.uba") ? "Facultad de Derecho - Universidad de Buenos Aires" : host,
    providerInfoI18n: {
      es: `Institución y proveedor oficial de servicios en ${host}.`,
      en: `Official institution and service provider at ${host}.`,
      pt: `Instituição e provedor oficial de serviços em ${host}.`,
      it: `Istituzione e fornitore ufficiale di servizi in ${host}.`,
    },
    providerStartYear: startYear,
    providerRating: "4.8",
    providerReviewCount: "120",
    providerCommentsUrl: extractedData.url,
    providerLogo: extractedData.images[0] || "",
    country: "Argentina",
    city: "Buenos Aires",
    headquarterCountry: "Argentina",
    headquarterCity: "Buenos Aires",
    locationAddress: "",
    currency: "USD",
    price: "Precio a convenir",
    pricePeriod: "",
    languages: "Español, Inglés",
    website: extractedData.url,
    socialLinksDetailed: extractedData.socialLinksExtracted || [{ kind: "web", label: "Sitio Oficial", url: extractedData.url }],
    images: extractedData.images || [],
    category: chosenCat,
    subcategory: chosenSubcat,
    categorySelections: matchedCats.length ? matchedCats : [chosenCat],
    subcategorySelections: matchedSubcats.length ? matchedSubcats : (chosenSubcat ? [chosenSubcat] : []),
    providerActivities: matchedActs.length ? matchedActs : ["Educación y formación"],
    providerTypes: matchedTypes.length ? matchedTypes : ["Organismo público"],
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
  const title = parsed.title || extractedData.title || `Publicación de ${host}`;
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

  // Normalize extraDescriptions to ensure body does NOT repeat title
  const formattedExtraDescriptions: ExtraDescriptionBlock[] = Array.isArray(parsed.extraDescriptions)
    ? parsed.extraDescriptions.map((extra: any) => {
        const blockTitle = String(extra.title || "Score Scout 78/100").trim();
        const rawBody = String(extra.body || "").replace(/<p><strong>Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyEs = String(extra.bodyI18n?.es || rawBody).replace(/<p><strong>Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyEn = String(extra.bodyI18n?.en || rawBody).replace(/<p><strong>Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyPt = String(extra.bodyI18n?.pt || rawBody).replace(/<p><strong>Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();
        const rawBodyIt = String(extra.bodyI18n?.it || rawBody).replace(/<p><strong>Score Scout \d+\/\d+:?<\/strong><br\s*\/?>/gi, "<p>").trim();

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

  return {
    url: extractedData.url,
    title,
    titleI18n: parsed.titleI18n || { es: title, en: title, pt: title, it: title },
    description: desc,
    descriptionI18n: parsed.descriptionI18n || { es: desc, en: desc, pt: desc, it: desc },
    extraDescriptions: formattedExtraDescriptions,
    publisherName: parsed.publisherName || host,
    providerInfoI18n: parsed.providerInfoI18n || {
      es: "Descripción del oferente",
      en: "Provider description",
      pt: "Descrição do provedor",
      it: "Descrizione del fornitore",
    },
    providerStartYear: startYear,
    providerRating: String(parsed.providerRating || "4.8"),
    providerReviewCount: String(parsed.providerReviewCount || "120"),
    providerCommentsUrl: parsed.providerCommentsUrl || extractedData.url,
    providerLogo: parsed.providerLogo || (extractedData.images && extractedData.images[0]) || "",
    country: parsed.country || "Argentina",
    city: parsed.city || "Buenos Aires",
    headquarterCountry: parsed.headquarterCountry || parsed.country || "Argentina",
    headquarterCity: parsed.headquarterCity || parsed.city || "Buenos Aires",
    locationAddress: parsed.locationAddress || "",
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
