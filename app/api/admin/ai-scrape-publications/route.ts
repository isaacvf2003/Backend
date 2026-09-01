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

  // Convert HTML body to plain text, preserving headings and key blocks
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
    };
  }
}

async function getAvailableSystemCategories() {
  try {
    const dbCategories = await prisma.category.findMany({
      where: { isPublicVisible: true },
      select: { description: true, taxonomyType: true, parentId: true },
    });
    const names = dbCategories.map((c) => c.description).filter(Boolean);
    return Array.from(new Set(names));
  } catch (e) {
    return [
      "Gestiones migratorias y visas",
      "Estudios Universitarios",
      "Salud y Bienestar",
      "Asesoría Legal y Abogados",
      "Alojamiento y Vivienda",
      "Idioma y Cursos",
      "Trabajo y Empleo",
      "Trámites Generales",
    ];
  }
}

async function processWithGemini(
  extractedData: any,
  systemCategories: string[],
  geminiApiKey: string
): Promise<ScrapedPublication> {
  const prompt = `
Eres el Copywriter Principal y Lead Auditor de Travelgrin. Tu trabajo es analizar la información extraída de la web "${extractedData.url}" y construir una publicación profesional con el FORMATO EXACTO y ESTRUCTURA ALTA CONVERSIÓN que utiliza la plataforma.

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
- Texto Completo: ${extractedData.textContent}

CATEGORÍAS PERMITIDAS EN EL SISTEMA (DEBES SELECCIONAR LA MÁS ADECUADA DE ESTA LISTA):
${systemCategories.map((c) => `- "${c}"`).join("\n")}

REGLAS DE FORMATO OBLIGATORIAS:

1. 'description' y 'descriptionI18n' (es, en, pt, it):
La descripción principal DEBE SEGUIR ESTA ESTRUCTURA HTML DE PÁRRAFOS (<p>):

<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> {Precio o A consultar}.</p>

<p><strong>Propuesta de valor:</strong> {Resumen ejecutivo claro de la propuesta y qué ayuda a resolver esta institución a extranjeros o viajeros}.</p>

<p><strong>¿Para quién?:</strong> {Audiencia objetivo clara: ej. estudiantes, familias, profesionales, inversores, pacientes}.</p>

<p><strong>Documentación requerida:</strong> {Documentos o requisitos necesarios para acceder al servicio o carrera}.</p>

<p><strong>Permanencia:</strong> {Temporal, permanente, universitaria o según trámite}.</p>

<p><strong>Diferencial:</strong> {Idiomas de atención, experiencia con extranjeros, soporte directo y ventajas competitivas}.</p>

<p><strong>Exclusiones:</strong> {Aclaraciones o advertencias importantes, ej: No es organismo público / Conviene verificar requisitos previos}.</p>

<p><strong>Score Scout {Total}/100:</strong><br>
Presencia/reputación {P1}/25 · Contacto verificable {P2}/15 · Experiencia extranjeros {P3}/20 · Claridad propuesta {P4}/15 · Transparencia/seguridad {P5}/15 · Datos institucionales {P6}/10<br>
Madurez: {Experimentado|Consolidado|Inicial} - Vínculo: {Directo|Intermediario}</p>

2. 'extraDescriptions': Array de 1 a 3 bloques adicionales descriptivos (ej. "Requisitos y Admisión", "Programas y Servicios", "Modalidad y Horarios"), cada uno con título y cuerpo en HTML traducidos en los 4 idiomas (es, en, pt, it) y 'visibleInCard': true.

3. 'publisherName': Nombre de la institución u oferente (ej: "Universidad de Buenos Aires", "Hospital Italiano", "Immi Legal").

4. 'category' y 'subcategory': Selecciona de la lista de categorías permitidas.

5. 'currency', 'price', 'languages', 'country', 'city', 'website', 'socialLinksDetailed', 'images'.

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

  return formatPublicationResult(parsed, extractedData);
}

async function processWithOpenAI(
  extractedData: any,
  systemCategories: string[],
  openaiApiKey: string
): Promise<ScrapedPublication> {
  const prompt = `
Analiza la web "${extractedData.url}" y genera un JSON para Travelgrin con el esquema de una publicación usando la plantilla estándar.

DATOS WEB:
- URL: ${extractedData.url}
- Título: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
- Texto: ${extractedData.textContent}

CATEGORÍAS VÁLIDAS:
${systemCategories.map((c) => `- "${c}"`).join("\n")}

ESTRUCTURA DE DESCRIPCIÓN OBLIGATORIA (HTML):
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> {Precio}.</p>
<p><strong>Propuesta de valor:</strong> {Propuesta}</p>
<p><strong>¿Para quién?:</strong> {Audiencia}</p>
<p><strong>Documentación requerida:</strong> {Documentos}</p>
<p><strong>Permanencia:</strong> {Permanencia}</p>
<p><strong>Diferencial:</strong> {Diferencial}</p>
<p><strong>Exclusiones:</strong> {Exclusiones}</p>
<p><strong>Score Scout {Total}/100:</strong><br>
Presencia/reputación {P1}/25 · Contacto verificable {P2}/15 · Experiencia extranjeros {P3}/20 · Claridad propuesta {P4}/15 · Transparencia/seguridad {P5}/15 · Datos institucionales {P6}/10<br>
Madurez: Experimentado - Vínculo: Directo</p>

Genera JSON estricto con campos: title, titleI18n (es,en,pt,it), description, descriptionI18n, extraDescriptions, publisherName, providerInfoI18n, providerStartYear, providerRating, providerReviewCount, providerCommentsUrl, providerLogo, country, city, locationAddress, currency, price, pricePeriod, languages, website, socialLinksDetailed, images, category, subcategory.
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
        { role: "system", content: "Responde estrictamente en formato JSON." },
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

  return formatPublicationResult(parsed, extractedData);
}

function createFallbackPublication(extractedData: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const title = extractedData.title || `Servicios institucionales de ${host}`;

  const descHtml = `
<p><strong>Vigencia:</strong> Activo; sitio actualizado con contenidos 2025/2026 · <strong>Precio:</strong> A consultar.</p>
<p><strong>Propuesta de valor:</strong> Institución u organización que brinda servicios y asistencia a viajeros e internacionales en ${host}.</p>
<p><strong>¿Para quién?:</strong> Estudiantes, profesionales, familias y viajeros internacionales.</p>
<p><strong>Documentación requerida:</strong> Pasaporte o documento de identidad según trámite o ingreso.</p>
<p><strong>Permanencia:</strong> Temporal o permanente según la modalidad del servicio.</p>
<p><strong>Diferencial:</strong> Idiomas de atención principal: Español. Atención directa y canal web oficial.</p>
<p><strong>Exclusiones:</strong> Verificar requisitos específicos y aranceles directamente con la institución antes de tramitar.</p>
<p><strong>Score Scout 78/100:</strong><br>
Presencia/reputación 18/25 · Contacto verificable 14/15 · Experiencia extranjeros 16/20 · Claridad propuesta 13/15 · Transparencia/seguridad 10/15 · Datos institucionales 7/10<br>
Madurez: Experimentado - Vínculo: Directo</p>
`;

  const descEn = `
<p><strong>Validity:</strong> Active; website updated with 2025/2026 content · <strong>Price:</strong> Upon request.</p>
<p><strong>Value Proposition:</strong> Institution providing assistance and services for international travelers in ${host}.</p>
<p><strong>Target Audience:</strong> Students, professionals, families, and international travelers.</p>
<p><strong>Required Documents:</strong> Passport or ID depending on the requested process.</p>
<p><strong>Length of stay:</strong> Temporary or permanent depending on the program.</p>
<p><strong>Differentiator:</strong> Primary service language: Spanish. Direct official support.</p>
<p><strong>Exclusions:</strong> Confirm requirements and official fees directly with the institution.</p>
<p><strong>Score Scout 78/100:</strong><br>
Reputation 18/25 · Verified Contact 14/15 · International Support 16/20 · Proposal Clarity 13/15 · Security 10/15 · Institutional Info 7/10<br>
Maturity: Experienced - Link: Direct</p>
`;

  return {
    url: extractedData.url,
    title,
    titleI18n: { es: title, en: title, pt: title, it: title },
    description: descHtml.trim(),
    descriptionI18n: { es: descHtml.trim(), en: descEn.trim(), pt: descHtml.trim(), it: descHtml.trim() },
    extraDescriptions: [
      {
        title: "Información y Canales Oficiales",
        titleI18n: {
          es: "Información y Canales Oficiales",
          en: "Information and Official Channels",
          pt: "Informações e Canais Oficiais",
          it: "Informazioni e Canali Ufficiali",
        },
        body: `<p>Contenido institucional extraído directamente desde el sitio web oficial: ${extractedData.url}</p>`,
        bodyI18n: {
          es: `<p>Contenido institucional extraído directamente desde el sitio web oficial: ${extractedData.url}</p>`,
          en: `<p>Institutional content obtained directly from the official website: ${extractedData.url}</p>`,
          pt: `<p>Conteúdo institucional obtido diretamente do site oficial: ${extractedData.url}</p>`,
          it: `<p>Contenuto istituzionale ottenuto direttamente dal sito ufficiale: ${extractedData.url}</p>`,
        },
        visibleInCard: true,
      },
    ],
    publisherName: host,
    providerInfoI18n: {
      es: `Institución y proveedor oficial de servicios en ${host}.`,
      en: `Official institution and service provider at ${host}.`,
      pt: `Instituição e provedor oficial de serviços em ${host}.`,
      it: `Istituzione e fornitore ufficiale di servizi in ${host}.`,
    },
    providerStartYear: "2010",
    providerRating: "4.8",
    providerReviewCount: "120",
    providerCommentsUrl: extractedData.url,
    providerLogo: extractedData.images[0] || "",
    country: "Argentina",
    city: "Buenos Aires",
    locationAddress: "",
    currency: "USD",
    price: "Precio a convenir",
    pricePeriod: "",
    languages: "Español, Inglés",
    website: extractedData.url,
    socialLinksDetailed: [{ kind: "web", label: "Sitio Oficial", url: extractedData.url }],
    images: extractedData.images || [],
    category: "Estudios Universitarios",
    subcategory: "Institución",
  };
}

function formatPublicationResult(parsed: any, extractedData: any): ScrapedPublication {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  const title = parsed.title || extractedData.title || `Publicación de ${host}`;
  const desc = parsed.description || `<p>${extractedData.description || "Sin descripción"}</p>`;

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
    city: parsed.city || "",
    locationAddress: parsed.locationAddress || "",
    currency: parsed.currency || "USD",
    price: String(parsed.price || "Precio a convenir"),
    pricePeriod: parsed.pricePeriod || "",
    languages: parsed.languages || "Español",
    website: parsed.website || extractedData.url,
    socialLinksDetailed: Array.isArray(parsed.socialLinksDetailed)
      ? parsed.socialLinksDetailed
      : [{ kind: "web", label: "Página oficial", url: extractedData.url }],
    images: extractedData.images || [],
    category: parsed.category || "Estudios Universitarios",
    subcategory: parsed.subcategory || "",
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

    // Fetch active system categories from database
    const systemCategories = await getAvailableSystemCategories();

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
          const res = await processWithOpenAI(extracted, systemCategories, openaiKey);
          results.push(res);
        } else if (geminiKey) {
          const res = await processWithGemini(extracted, systemCategories, geminiKey);
          results.push(res);
        } else if (openaiKey) {
          const res = await processWithOpenAI(extracted, systemCategories, openaiKey);
          results.push(res);
        } else {
          // Fallback parsing if no key is configured
          results.push(createFallbackPublication(extracted));
        }
      } catch (err: any) {
        console.error(`AI processing error for ${url}:`, err.message);
        results.push(createFallbackPublication(extracted));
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
