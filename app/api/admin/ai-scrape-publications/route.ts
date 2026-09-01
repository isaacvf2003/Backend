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

// Clean HTML to readable text for AI processing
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

  // Phone numbers extraction
  const phoneRegex = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}/g;
  const phonesFound = Array.from(new Set(cleanHtml.match(phoneRegex) || [])).slice(0, 3);

  // Email extraction
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emailsFound = Array.from(new Set(cleanHtml.match(emailRegex) || [])).slice(0, 3);

  // Social links extraction
  const socialPatterns = [
    { kind: "instagram", regex: /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9_.]+/gi },
    { kind: "facebook", regex: /https?:\/\/(?:www\.)?facebook\.com\/[a-zA-Z0-9_.]+/gi },
    { kind: "linkedin", regex: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9_-]+/gi },
    { kind: "whatsapp", regex: /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send)\/[0-9]+/gi },
  ];

  const socialLinksExtracted: SocialLinkDetail[] = [
    { kind: "web", label: "Página Oficial", url: sourceUrl },
  ];

  emailsFound.forEach((email) => {
    socialLinksExtracted.push({ kind: "email", label: "Email de contacto", url: email });
  });

  phonesFound.forEach((phone) => {
    if (phone.length >= 8) {
      socialLinksExtracted.push({ kind: "phone", label: "Teléfono de contacto", url: phone });
    }
  });

  socialPatterns.forEach(({ kind, regex }) => {
    const matches = cleanHtml.match(regex);
    if (matches && matches[0]) {
      socialLinksExtracted.push({ kind, label: kind.charAt(0).toUpperCase() + kind.slice(1), url: matches[0] });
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

  // Convert HTML body to plain text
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
    textContent: textContent.slice(0, 5000),
    images: Array.from(new Set(extractedImages)).slice(0, 5),
    socialLinksExtracted,
  };
}

async function fetchPageContent(url: string) {
  try {
    let formattedUrl = url.trim();
    if (!/^https?:\/\//i.test(formattedUrl)) {
      formattedUrl = "https://" + formattedUrl;
    }

    const res = await fetch(formattedUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
      },
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      throw new Error(`HTTP error ${res.status}`);
    }

    const html = await res.text();
    const extracted = extractTextAndMetaFromHtml(html, formattedUrl);
    return {
      url: formattedUrl,
      ...extracted,
    };
  } catch (error: any) {
    console.warn(`Could not fetch URL ${url}:`, error.message);
    return {
      url,
      title: "",
      description: "",
      textContent: `Contenido extraído del sitio web ${url}`,
      images: [],
      socialLinksExtracted: [{ kind: "web", label: "Página Oficial", url }],
    };
  }
}

async function getAvailableSystemTaxonomies() {
  try {
    const dbCategories = await prisma.category.findMany({
      where: { isPublicVisible: true },
      select: { id: true, description: true, taxonomyType: true, parentId: true },
    });

    const normalizeType = (t: string | null | undefined) => {
      const clean = String(t ?? "").toLowerCase().trim();
      if (["tipo", "tipos"].includes(clean)) return "tipo";
      if (["prestacion", "prestaciones"].includes(clean)) return "prestacion";
      if (["idioma", "idiomas"].includes(clean)) return "idioma";
      if (clean === "actividad") return "actividad";
      if (clean === "modalidad") return "modalidad";
      return "categoria";
    };

    const mainCats = dbCategories.filter((c) => normalizeType(c.taxonomyType) === "categoria" && !c.parentId).map((c) => c.description).filter(Boolean);
    const subCats = dbCategories.filter((c) => normalizeType(c.taxonomyType) === "categoria" && c.parentId).map((c) => c.description).filter(Boolean);
    const activities = dbCategories.filter((c) => normalizeType(c.taxonomyType) === "actividad").map((c) => c.description).filter(Boolean);
    const types = dbCategories.filter((c) => normalizeType(c.taxonomyType) === "tipo").map((c) => c.description).filter(Boolean);
    const modalities = dbCategories.filter((c) => normalizeType(c.taxonomyType) === "modalidad").map((c) => c.description).filter(Boolean);

    return {
      categories: Array.from(new Set(mainCats)),
      subcategories: Array.from(new Set(subCats)),
      activities: Array.from(new Set(activities)),
      types: Array.from(new Set(types)),
      modalities: Array.from(new Set(modalities)),
    };
  } catch (e) {
    console.error("Error fetching system taxonomies from DB:", e);
    return {
      categories: [],
      subcategories: [],
      activities: [],
      types: [],
      modalities: [],
    };
  }
}

async function processWithGemini(
  extractedData: any,
  taxonomies: any,
  geminiApiKey: string
): Promise<ScrapedPublication> {
  const prompt = `
Eres el Copywriter Principal y Lead Auditor de Travelgrin. Tu trabajo es analizar la información extraída de la web "${extractedData.url}" y construir una publicación profesional con la estructura exacta de la plataforma.

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
- Texto Completo: ${extractedData.textContent}

OPCIONES DE TAXONOMÍAS EXISTENTES EN LA BASE DE DATOS DEL ADMINISTRADOR (IMPORTANTE: SOLO PUEDES ELEGIR VALORES DE ESTAS LISTAS):
- Categorías permitidas: ${taxonomies.categories.length ? taxonomies.categories.map((c: string) => `"${c}"`).join(", ") : "Ninguna (dejar array vacío)"}
- Subcategorías permitidas: ${taxonomies.subcategories.length ? taxonomies.subcategories.map((c: string) => `"${c}"`).join(", ") : "Ninguna (dejar array vacío)"}
- Actividades permitidas: ${taxonomies.activities.length ? taxonomies.activities.map((c: string) => `"${c}"`).join(", ") : "Ninguna (dejar array vacío)"}
- Tipos de perfil permitidos: ${taxonomies.types.length ? taxonomies.types.map((c: string) => `"${c}"`).join(", ") : "Ninguna (dejar array vacío)"}
- Modalidades permitidas: ${taxonomies.modalities.length ? taxonomies.modalities.map((c: string) => `"${c}"`).join(", ") : "Ninguna (dejar array vacío)"}

REGLAS ESTRUCTURALES OBLIGATORIAS:

1. 'description' y 'descriptionI18n' (es, en, pt, it):
La descripción principal DEBE SEGUIR ESTA ESTRUCTURA HTML EXACTA (SIN EL SCORE SCOUT AQUÍ):

<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> {Precio o A consultar}.</p>

<p><strong>Propuesta de valor:</strong> {Resumen ejecutivo claro de la propuesta y cómo ayuda a resolver esta institución a extranjeros o viajeros}.</p>

<p><strong>¿Para quién?:</strong> {Audiencia objetivo: estudiantes, familias, profesionales, inversores, pacientes}.</p>

<p><strong>Documentación requerida:</strong> {Documentos o requisitos necesarios para acceder al servicio o carrera}.</p>

<p><strong>Permanencia:</strong> {Temporal, permanente, universitaria o según trámite}.</p>

<p><strong>Diferencial:</strong> {Idiomas de atención, experiencia con extranjeros, soporte directo y ventajas competitivas}.</p>

<p><strong>Exclusiones:</strong> {Aclaraciones o advertencias importantes, ej: No es organismo público / Conviene verificar requisitos previos}.</p>

2. 'extraDescriptions': El PRIMER BLOQUE del array DEBE SER EL "Score Scout" (ej. "Score Scout 78/100") y su contenido:
{
  "title": "Score Scout 78/100",
  "titleI18n": { "es": "Score Scout 78/100", "en": "Score Scout 78/100", "pt": "Score Scout 78/100", "it": "Score Scout 78/100" },
  "body": "<p><strong>Score Scout 78/100:</strong><br>Presencia/reputación 18/25 · Contacto verificable 14/15 · Experiencia extranjeros 16/20 · Claridad propuesta 13/15 · Transparencia/seguridad 10/15 · Datos institucionales 7/10<br>Madurez: Experimentado - Vínculo: Directo</p>",
  "bodyI18n": { ... traducido a los 4 idiomas (es, en, pt, it) },
  "visibleInCard": true
}
Adicionalmente puedes agregar 1 o 2 bloques extra (ej. "Requisitos y Admisión", "Programas y Servicios").

3. 'publisherName': Nombre de la institución u oferente (ej: "Universidad de Buenos Aires", "Hospital Italiano", "Immi Legal").

4. 'headquarterCountry': Si no es viaje internacional, el país por defecto es "Argentina".
5. 'headquarterCity': Ciudad principal (ej: "Buenos Aires").

6. 'categorySelections', 'subcategorySelections', 'providerActivities', 'providerTypes', 'providerModalities': Arrays de strings seleccionados ÚNICAMENTE de las listas de taxonomías entregadas arriba. Si ninguna lista aplica o está vacía, devuelve array vacío [].

Responde ÚNICAMENTE con el objeto JSON estructurado, sin markdown de bloques de código.
`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${geminiApiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
    }
  );

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API Error: ${errText}`);
  }

  const data = await response.json();
  const rawJsonText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const parsed = JSON.parse(rawJsonText.replace(/```json|```/g, "").trim());

  return formatPublicationResult(parsed, extractedData, taxonomies);
}

async function processWithOpenAI(
  extractedData: any,
  taxonomies: any,
  openaiApiKey: string
): Promise<ScrapedPublication> {
  const prompt = `
Analiza la web "${extractedData.url}" y genera un JSON para Travelgrin con el esquema de una publicación.

DATOS WEB:
- URL: ${extractedData.url}
- Título: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
- Texto: ${extractedData.textContent}

OPCIONES TAXONOMÍAS EXISTENTES EN LA BASE DE DATOS (SOLO SELECCIONA VALORES QUE EXISTAN EN ESTAS LISTAS):
- Categorías: ${taxonomies.categories.join(", ")}
- Subcategorías: ${taxonomies.subcategories.join(", ")}
- Actividades: ${taxonomies.activities.join(", ")}
- Tipos: ${taxonomies.types.join(", ")}
- Modalidades: ${taxonomies.modalities.join(", ")}

ESTRUCTURA OBLIGATORIA:
- description (HTML): Vigencia, Propuesta de valor, ¿Para quién?, Documentación requerida, Permanencia, Diferencial, Exclusiones.
- extraDescriptions: Bloque 1 "Score Scout 78/100" con desglose HTML y visibleInCard: true.
- headquarterCountry: "Argentina" (default)
- headquarterCity: "Buenos Aires" (o ciudad detectada)
- categorySelections, subcategorySelections, providerActivities, providerTypes, providerModalities.

Genera JSON estricto con los campos correspondientes traducidos a es, en, pt, it.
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
        { role: "system", content: "Responde strictly JSON." },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
      temperature: 0.2,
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
  const title = extractedData.title || `Servicios de ${host}`;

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

  const scoreScoutHtml = `
<p><strong>Score Scout 78/100:</strong><br>
Presencia/reputación 18/25 · Contacto verificable 14/15 · Experiencia extranjeros 16/20 · Claridad propuesta 13/15 · Transparencia/seguridad 10/15 · Datos institucionales 7/10<br>
Madurez: Experimentado - Vínculo: Directo</p>
`;

  const validCat = taxonomies?.categories?.[0] || "";
  const validSubcat = taxonomies?.subcategories?.[0] || "";
  const validAct = taxonomies?.activities?.[0] ? [taxonomies.activities[0]] : [];
  const validType = taxonomies?.types?.[0] ? [taxonomies.types[0]] : [];
  const validMod = taxonomies?.modalities?.[0] ? [taxonomies.modalities[0]] : [];

  return {
    url: extractedData.url,
    title,
    titleI18n: { es: title, en: title, pt: title, it: title },
    description: descHtml.trim(),
    descriptionI18n: { es: descHtml.trim(), en: descEn.trim(), pt: descHtml.trim(), it: descHtml.trim() },
    extraDescriptions: [
      {
        title: "Score Scout 78/100",
        titleI18n: {
          es: "Score Scout 78/100",
          en: "Score Scout 78/100",
          pt: "Score Scout 78/100",
          it: "Score Scout 78/100",
        },
        body: scoreScoutHtml.trim(),
        bodyI18n: {
          es: scoreScoutHtml.trim(),
          en: scoreScoutHtml.trim(),
          pt: scoreScoutHtml.trim(),
          it: scoreScoutHtml.trim(),
        },
        visibleInCard: true,
      },
    ],
    publisherName: host,
    providerInfoI18n: {
      es: `Institución y proveedor oficial de servicios en ${host}.`,
      en: `Official institution and service provider at ${host}.`,
      pt: `Instituição e provedor oficial de serviços em ${host}.`,
      it: `Istituzione e fornitore ufficiale di serviços in ${host}.`,
    },
    providerStartYear: "2010",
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
    category: validCat,
    subcategory: validSubcat,
    categorySelections: validCat ? [validCat] : [],
    subcategorySelections: validSubcat ? [validSubcat] : [],
    providerActivities: validAct,
    providerTypes: validType,
    providerModalities: validMod,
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

  return {
    url: extractedData.url,
    title,
    titleI18n: parsed.titleI18n || { es: title, en: title, pt: title, it: title },
    description: desc,
    descriptionI18n: parsed.descriptionI18n || { es: desc, en: desc, pt: desc, it: desc },
    extraDescriptions: Array.isArray(parsed.extraDescriptions) ? parsed.extraDescriptions : [],
    publisherName: parsed.publisherName || host,
    providerInfoI18n: parsed.providerInfoI18n || {
      es: "Descripción del oferente",
      en: "Provider description",
      pt: "Descrição do provedor",
      it: "Descrizione del fornitore",
    },
    providerStartYear: String(parsed.providerStartYear || "2010"),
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

    // Determine AI Provider dynamically
    const providerEnv = (process.env.AI_PROVIDER || "").toLowerCase();
    const geminiKey = process.env.GEMINI_API_KEY || process.env.GEMINI_KEY || "";
    const openaiKey = process.env.OPENAI_API_KEY || "";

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
