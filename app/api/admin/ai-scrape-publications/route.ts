import { NextResponse } from "next/server";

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
  const cleanHtml = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
                        .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "");

  // Meta extraction
  const getMetaTag = (nameOrProperty: string) => {
    const match = cleanHtml.match(new RegExp(`<meta[^>]*?(?:name|property)=["']${nameOrProperty}["'][^>]*?content=["']([^"']+)["']`, "i"))
               || cleanHtml.match(new RegExp(`<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["']${nameOrProperty}["']`, "i"));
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
  while ((imgMatch = imgRegex.exec(cleanHtml)) !== null && count < 8) {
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
    textContent: textContent.slice(0, 4500),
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
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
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

async function processWithGemini(extractedData: any, geminiApiKey: string): Promise<ScrapedPublication> {
  const prompt = `
Eres un asistente de IA experto en crear publicaciones de servicios y turismo educativo/profesional/médico para Travelgrin.
Analiza la siguiente información extraída del sitio web "${extractedData.url}" y genera un objeto JSON completo para crear una publicación en la plataforma.

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
- Texto Principal: ${extractedData.textContent}

REQUISITOS OBLIGATORIOS PARA EL OBJETO JSON:
1. Debes generar contenido traducido en 4 idiomas: 'es' (Español), 'en' (Inglés), 'pt' (Portugués), 'it' (Italiano).
2. 'titleI18n': Objeto con el título comercial de la publicación en los 4 idiomas.
3. 'descriptionI18n': Objeto con una descripción completa en HTML (párrafos <p>, listas <ul><li>) en los 4 idiomas.
4. 'extraDescriptions': Array de 1 a 3 bloques de descripción adicionales opcionales si aplica (ej. 'Requisitos', 'Programas/Carreras', 'Preguntas Frecuentes', 'Modalidad'). Cada uno con 'title', 'titleI18n', 'body', 'bodyI18n' (HTML) y 'visibleInCard': true o false.
5. 'publisherName': Nombre de la institución u oferente (ej: "Universidad de Buenos Aires", "Hospital Italiano", "Estudio Jurídico Pérez & Asoc").
6. 'providerInfoI18n': Objeto con la descripción de la institución en los 4 idiomas.
7. 'providerStartYear': Año de inicio de actividad (estimado o extraído, ej: "1950" o "2010").
8. 'providerRating': Score estimado de 4.0 a 5.0 (ej: "4.8").
9. 'providerReviewCount': Número estimado de reseñas (ej: "120").
10. 'country': País donde opera la institución (ej: "Argentina", "España", "Estados Unidos").
11. 'city': Ciudad principal (ej: "Buenos Aires", "Madrid").
12. 'price': Si hay costo indicar el número como string, si es variable o no aplica poner "Precio a convenir".
13. 'currency': Moneda (ARS, USD, EUR, BRL, CLP, COP, MXN, PEN, UYU, JPY). Default "USD".
14. 'languages': Idiomas hablados (ej: "Español, Inglés").
15. 'website': URL del sitio web.
16. 'socialLinksDetailed': Array de objetos { "kind": "web|whatsapp|instagram|linkedin|email|phone", "label": "Nombre", "url": "URL/link" }.
17. 'category': Categoría sugerida (ej: "Estudios Universitarios", "Salud y Bienestar", "Asesoría Legal").
18. 'subcategory': Subcategoría sugerida.

Responde ÚNICAMENTE con el objeto JSON válido, sin bloques de código markdown ni texto adicional.
`;

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${geminiApiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API Error: ${errText}`);
  }

  const data = await response.json();
  const rawJsonText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const parsed = JSON.parse(rawJsonText.replace(/```json|```/g, "").trim());

  return formatPublicationResult(parsed, extractedData);
}

async function processWithOpenAI(extractedData: any, openaiApiKey: string): Promise<ScrapedPublication> {
  const prompt = `
Analiza la siguiente información extraída del sitio web "${extractedData.url}" y genera un JSON para Travelgrin con el esquema de una publicación.

DATOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
- Texto: ${extractedData.textContent}

GENERA UN JSON CON ESTA ESTRUCTURA EXACTA:
{
  "title": "string",
  "titleI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
  "description": "<p>string HTML</p>",
  "descriptionI18n": { "es": "<p>...</p>", "en": "<p>...</p>", "pt": "<p>...</p>", "it": "<p>...</p>" },
  "extraDescriptions": [
    {
      "title": "string",
      "titleI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
      "body": "<p>string HTML</p>",
      "bodyI18n": { "es": "<p>...</p>", "en": "<p>...</p>", "pt": "<p>...</p>", "it": "<p>...</p>" },
      "visibleInCard": true
    }
  ],
  "publisherName": "string",
  "providerInfoI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
  "providerStartYear": "2010",
  "providerRating": "4.8",
  "providerReviewCount": "150",
  "providerCommentsUrl": "",
  "providerLogo": "",
  "country": "Argentina",
  "city": "Buenos Aires",
  "locationAddress": "",
  "currency": "USD",
  "price": "Precio a convenir",
  "pricePeriod": "",
  "languages": "Español, Inglés",
  "website": "${extractedData.url}",
  "socialLinksDetailed": [
    { "kind": "web", "label": "Sitio Web Oficial", "url": "${extractedData.url}" }
  ],
  "category": "Educación / Servicios",
  "subcategory": "Institucional"
}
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
      temperature: 0.3,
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
  const title = extractedData.title || `Servicios de ${new URL(extractedData.url).hostname}`;
  const desc = extractedData.description || extractedData.textContent.slice(0, 300) || "Información y servicios ofrecidos.";

  return {
    url: extractedData.url,
    title,
    titleI18n: { es: title, en: title, pt: title, it: title },
    description: `<p>${desc}</p>`,
    descriptionI18n: { es: `<p>${desc}</p>`, en: `<p>${desc}</p>`, pt: `<p>${desc}</p>`, it: `<p>${desc}</p>` },
    extraDescriptions: [
      {
        title: "Información Adicional",
        titleI18n: { es: "Información Adicional", en: "Additional Information", pt: "Informações Adicionais", it: "Informazioni Aggiuntive" },
        body: `<p>Obtenido directamente desde ${extractedData.url}</p>`,
        bodyI18n: {
          es: `<p>Obtenido directamente desde ${extractedData.url}</p>`,
          en: `<p>Obtained directly from ${extractedData.url}</p>`,
          pt: `<p>Obtido diretamente de ${extractedData.url}</p>`,
          it: `<p>Ottenuto direttamente da ${extractedData.url}</p>`,
        },
        visibleInCard: true,
      },
    ],
    publisherName: new URL(extractedData.url).hostname.replace("www.", ""),
    providerInfoI18n: { es: "Institución y proveedor de servicios.", en: "Institution and service provider.", pt: "Instituição e provedora de serviços.", it: "Istituzione e fornitore di servizi." },
    providerStartYear: "2015",
    providerRating: "4.7",
    providerReviewCount: "85",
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
    socialLinksDetailed: [
      { kind: "web", label: "Sitio Web", url: extractedData.url }
    ],
    images: extractedData.images || [],
    category: "Servicios Generales",
    subcategory: "Institución",
  };
}

function formatPublicationResult(parsed: any, extractedData: any): ScrapedPublication {
  const title = parsed.title || extractedData.title || "Publicación Generada por IA";
  const desc = parsed.description || `<p>${extractedData.description || "Sin descripción"}</p>`;

  return {
    url: extractedData.url,
    title,
    titleI18n: parsed.titleI18n || { es: title, en: title, pt: title, it: title },
    description: desc,
    descriptionI18n: parsed.descriptionI18n || { es: desc, en: desc, pt: desc, it: desc },
    extraDescriptions: Array.isArray(parsed.extraDescriptions) ? parsed.extraDescriptions : [],
    publisherName: parsed.publisherName || extractedData.title || "Oferente Web",
    providerInfoI18n: parsed.providerInfoI18n || { es: "Descripción de oferente", en: "Provider description", pt: "Descrição do provedor", it: "Descrizione del fornitore" },
    providerStartYear: String(parsed.providerStartYear || "2010"),
    providerRating: String(parsed.providerRating || "4.8"),
    providerReviewCount: String(parsed.providerReviewCount || "100"),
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
    socialLinksDetailed: Array.isArray(parsed.socialLinksDetailed) ? parsed.socialLinksDetailed : [
      { kind: "web", label: "Página oficial", url: extractedData.url }
    ],
    images: extractedData.images || [],
    category: parsed.category || "General",
    subcategory: parsed.subcategory || "",
  };
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const urls: string[] = Array.isArray(body.urls) ? body.urls.filter(Boolean) : (body.url ? [body.url] : []);

    if (!urls.length) {
      return NextResponse.json({ error: "Debe proporcionar al menos una URL válida." }, { status: 400 });
    }

    // Determine AI Provider dynamically
    // Environmental Variables check:
    // AI_PROVIDER: 'gemini' | 'openai'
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
          const res = await processWithOpenAI(extracted, openaiKey);
          results.push(res);
        } else if (geminiKey) {
          const res = await processWithGemini(extracted, geminiKey);
          results.push(res);
        } else if (openaiKey) {
          const res = await processWithOpenAI(extracted, openaiKey);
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
