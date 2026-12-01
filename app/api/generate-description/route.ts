// app/api/generate-description/route.ts
import { getAdminFromCookie } from "@/app/api/_lib/auth";
import { authenticateAutomationRequest, extractBearerToken } from "@/app/api/_lib/automationAuth";
import { rateLimitShared, rateLimitSharedGlobal, safeFetchExternalUrl } from "@/app/api/_lib/security";

export const maxDuration = 45;

const OBVIOUS_BOT_UA =
  /bot|spider|crawler|curl|wget|python|aiohttp|httpclient|node-fetch|axios|postmanruntime|insomnia/i;

export type AssistantFieldKey =
  | "publicationTitle"
  | "description"
  | "included"
  | "notIncluded"
  | "providerDescription"
  | "durationSchedule"
  | "highlightBenefit"
  | "howToStartSteps"
  | "faqs";

export type AssistantSuggestion = {
  field: AssistantFieldKey;
  label: string;
  reason?: string;
  value: string | string[] | Array<{ question: string; answer: string }>;
};

type FormContextInput = {
  publicationTitle?: string;
  profileName?: string;
  typeProfile?: string;
  selectedCategory?: string;
  actingAs?: string;
  destinationCountry?: string;
  city?: string;
  languages?: string[];
  description?: string;
  included?: string;
  notIncluded?: string;
  providerDescription?: string;
  durationSchedule?: string;
  highlightBenefit?: string;
  howToStartSteps?: string[];
  faqs?: Array<{ question: string; answer: string }>;
  website?: string;
  filterLabels?: string[];
  priceSummary?: string;
  step?: "basic" | "featured" | "preview";
};

const FIELD_LABELS: Record<string, Record<AssistantFieldKey, string>> = {
  es: {
    publicationTitle: "Título de la publicación",
    description: "Descripción principal",
    included: "Qué incluye",
    notIncluded: "Qué no incluye / A tener en cuenta",
    providerDescription: "Sobre el oferente",
    durationSchedule: "Duración y fechas",
    highlightBenefit: "Beneficio diferencial",
    howToStartSteps: "Cómo empezar (pasos)",
    faqs: "Preguntas frecuentes (FAQs)",
  },
  en: {
    publicationTitle: "Publication title",
    description: "Main description",
    included: "What is included",
    notIncluded: "Not included / Important notes",
    providerDescription: "About the provider",
    durationSchedule: "Duration & start dates",
    highlightBenefit: "Key highlight / benefit",
    howToStartSteps: "How to get started (steps)",
    faqs: "Frequently asked questions (FAQs)",
  },
  pt: {
    publicationTitle: "Título da publicação",
    description: "Descrição principal",
    included: "O que inclui",
    notIncluded: "O que não inclui / Avisos",
    providerDescription: "Sobre o ofertante",
    durationSchedule: "Duração e datas",
    highlightBenefit: "Benefício diferencial",
    howToStartSteps: "Como começar (passos)",
    faqs: "Perguntas frequentes (FAQs)",
  },
  it: {
    publicationTitle: "Titolo della pubblicazione",
    description: "Descrizione principale",
    included: "Cosa include",
    notIncluded: "Cosa non include / Note",
    providerDescription: "Chi siamo",
    durationSchedule: "Durata e date",
    highlightBenefit: "Vantaggio principale",
    howToStartSteps: "Come iniziare (passaggi)",
    faqs: "Domande frequenti (FAQ)",
  },
};

const ALLOWED_FIELDS = new Set<AssistantFieldKey>([
  "publicationTitle",
  "description",
  "included",
  "notIncluded",
  "providerDescription",
  "durationSchedule",
  "highlightBenefit",
  "howToStartSteps",
  "faqs",
]);

function normalizeOrigin(value: string | null) {
  if (!value) return "";
  try {
    return new URL(value).origin.replace(/\/$/, "");
  } catch {
    return "";
  }
}

function isAllowedBrowserOrigin(req: Request): boolean {
  const origin = normalizeOrigin(req.headers.get("origin"));
  const referer = normalizeOrigin(req.headers.get("referer"));
  const requestOrigin = origin || referer;
  if (!requestOrigin) return false;

  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  const proto = req.headers.get("x-forwarded-proto") || "https";
  const sameHostOrigin = host ? `${proto}://${host}`.replace(/\/$/, "") : "";

  const configured = [
    process.env.FRONTEND_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.APP_URL,
    ...((process.env.API_CORS_ORIGINS || "").split(",")),
    "https://travelgrin.com",
    "https://www.travelgrin.com",
  ]
    .map((v) => normalizeOrigin(v ?? null))
    .filter(Boolean);

  const allowedOrigins = new Set([sameHostOrigin, ...configured].filter(Boolean));
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestOrigin);
  const isVercelPreview = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(requestOrigin);
  return allowedOrigins.has(requestOrigin) || isLocalhost || isVercelPreview;
}

function cleanText(value: unknown, maxLen = 600) {
  return (value || "").toString().trim().slice(0, maxLen);
}

function cleanLocale(value: unknown): "es" | "en" | "pt" | "it" {
  const raw = cleanText(value, 10).toLowerCase();
  if (raw.startsWith("en")) return "en";
  if (raw.startsWith("pt")) return "pt";
  if (raw.startsWith("it")) return "it";
  return "es";
}

function stripHtmlToText(html: string, maxLen = 3500): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

async function fetchSafeWebsiteExcerpt(rawUrl: string): Promise<string> {
  const trimmed = cleanText(rawUrl, 500);
  if (!trimmed) return "";
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const res = await safeFetchExternalUrl(candidate, {
      method: "GET",
      headers: {
        "User-Agent": "TravelGrinAssistant/1.0 (+https://travelgrin.com)",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return "";
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("text/html") && !contentType.includes("text/plain")) return "";
    const rawHtml = await res.text();
    const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const metaDescMatch = rawHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    const pageTitle = titleMatch ? cleanText(titleMatch[1].replace(/\s+/g, " "), 180) : "";
    const metaDesc = metaDescMatch ? cleanText(metaDescMatch[1].replace(/\s+/g, " "), 320) : "";
    const bodyText = stripHtmlToText(rawHtml, 2800);
    return [
      pageTitle ? `Título web: ${pageTitle}` : "",
      metaDesc ? `Meta descripción: ${metaDesc}` : "",
      bodyText ? `Contenido web: ${bodyText}` : "",
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 3400);
  } catch {
    return "";
  }
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced?.[1]?.trim() || trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
      } catch {}
    }
  }
  return null;
}

type ChatHistoryItem = {
  role: "user" | "assistant";
  content: string;
};

async function callOpenAiCompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  history: ChatHistoryItem[],
  userPrompt: string,
): Promise<string | null> {
  if (!apiKey) return null;
  try {
    const endpoint = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
    const messages = [
      { role: "system", content: systemPrompt },
      ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: userPrompt },
    ];
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(14000),
      body: JSON.stringify({
        model,
        temperature: 0.65,
        response_format: { type: "json_object" },
        messages,
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    return typeof content === "string" && content.trim() ? content : null;
  } catch {
    return null;
  }
}

async function callOpenAiAssistant(
  systemPrompt: string,
  history: ChatHistoryItem[],
  userPrompt: string,
): Promise<string | null> {
  const apiKey = cleanText(
    process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || process.env.NEXT_PUBLIC_OPENAI_API_KEY,
    300,
  );
  if (apiKey) {
    const out = await callOpenAiCompatible("https://api.openai.com/v1", apiKey, "gpt-4o-mini", systemPrompt, history, userPrompt);
    if (out) return out;
  }
  const searchKey = cleanText(process.env.AI_SEARCH_API_KEY, 300);
  const searchProvider = cleanText(process.env.AI_SEARCH_PROVIDER, 40).toLowerCase();
  if (searchKey && searchProvider !== "gemini") {
    const baseUrl = cleanText(process.env.AI_SEARCH_BASE_URL, 200) || "https://api.openai.com/v1";
    const model = cleanText(process.env.AI_SEARCH_MODEL, 80) || "gpt-4o-mini";
    const out = await callOpenAiCompatible(baseUrl, searchKey, model, systemPrompt, history, userPrompt);
    if (out) return out;
  }
  return null;
}

async function callGeminiAssistant(
  systemPrompt: string,
  history: ChatHistoryItem[],
  userPrompt: string,
): Promise<string | null> {
  const searchProvider = cleanText(process.env.AI_SEARCH_PROVIDER, 40).toLowerCase();
  const apiKey = cleanText(
    process.env.GEMINI_API_KEY ||
      process.env.GEMINI_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
      (searchProvider === "gemini" ? process.env.AI_SEARCH_API_KEY : ""),
    300,
  );
  if (!apiKey) return null;
  const historyTranscript = history.length
    ? `\nRecent conversation:\n${history
        .slice(-8)
        .map((m) => `${m.role === "user" ? "Provider" : "Assistant"}: ${m.content}`)
        .join("\n")}\n`
    : "";
  const models = ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-1.5-flash"];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(11000),
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: `${systemPrompt}${historyTranscript}\n${userPrompt}` }] }],
            generationConfig: {
              temperature: 0.65,
              responseMimeType: "application/json",
            },
          }),
        },
      );
      if (!res.ok) continue;
      const data = await res.json();
      const parts: Array<{ text?: string; thought?: boolean }> = data?.candidates?.[0]?.content?.parts || [];
      const nonThought = parts.filter((p) => !p?.thought && typeof p?.text === "string").map((p) => p.text).join("");
      const text = (nonThought || parts?.[0]?.text || "").trim();
      if (text) return text;
    } catch {
      continue;
    }
  }
  return null;
}

async function callAnthropicAssistant(
  systemPrompt: string,
  history: ChatHistoryItem[],
  userPrompt: string,
): Promise<string | null> {
  const apiKey = cleanText(process.env.ANTHROPIC_API_KEY, 300);
  if (!apiKey) return null;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      signal: AbortSignal.timeout(14000),
      body: JSON.stringify({
        model: "claude-3-5-haiku-latest",
        max_tokens: 1400,
        system: systemPrompt,
        messages: [
          ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const textBlock = Array.isArray(data?.content) ? data.content.find((b: any) => b?.type === "text") : null;
    return typeof textBlock?.text === "string" && textBlock.text.trim() ? textBlock.text : null;
  } catch {
    return null;
  }
}

const FIELD_ALIASES: Record<string, AssistantFieldKey> = {
  publicationtitle: "publicationTitle",
  title: "publicationTitle",
  titulo: "publicationTitle",
  description: "description",
  descripcion: "description",
  contanos: "description",
  included: "included",
  incluye: "included",
  notincluded: "notIncluded",
  not_included: "notIncluded",
  noincluye: "notIncluded",
  providerdescription: "providerDescription",
  providerinfo: "providerDescription",
  about: "providerDescription",
  sobre: "providerDescription",
  durationschedule: "durationSchedule",
  duration: "durationSchedule",
  duracion: "durationSchedule",
  highlightbenefit: "highlightBenefit",
  benefit: "highlightBenefit",
  beneficio: "highlightBenefit",
  howtostartsteps: "howToStartSteps",
  steps: "howToStartSteps",
  pasos: "howToStartSteps",
  faqs: "faqs",
  faq: "faqs",
  preguntas: "faqs",
};

function resolveAssistantField(raw: unknown): AssistantFieldKey | null {
  const rawStr = cleanText(raw, 40);
  if (ALLOWED_FIELDS.has(rawStr as AssistantFieldKey)) return rawStr as AssistantFieldKey;
  const key = rawStr.toLowerCase().replace(/[\s\-_]+/g, "");
  return FIELD_ALIASES[key] ?? null;
}

function sanitizeSuggestions(rawSuggestions: unknown, locale: "es" | "en" | "pt" | "it"): AssistantSuggestion[] {
  if (!Array.isArray(rawSuggestions)) return [];
  const labels = FIELD_LABELS[locale] || FIELD_LABELS.es;
  const result: AssistantSuggestion[] = [];
  const seen = new Set<string>();

  for (const entry of rawSuggestions) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const field = resolveAssistantField(obj.field);
    if (!field || seen.has(field)) continue;

    if (field === "howToStartSteps") {
      const steps = Array.isArray(obj.value)
        ? obj.value.map((s) => cleanText(s, 220)).filter(Boolean).slice(0, 3)
        : typeof obj.value === "string"
          ? obj.value.split(/\n+/).map((s) => cleanText(s.replace(/^\d+[\.\)\-\s]+/, ""), 220)).filter(Boolean).slice(0, 3)
          : [];
      if (!steps.length) continue;
      seen.add(field);
      result.push({
        field,
        label: labels[field],
        reason: cleanText(obj.reason, 220) || undefined,
        value: steps,
      });
      continue;
    }

    if (field === "faqs") {
      const faqs = Array.isArray(obj.value)
        ? obj.value
            .filter((item) => item && typeof item === "object")
            .map((item: any) => ({
              question: cleanText(item.question ?? item.q, 180),
              answer: cleanText(item.answer ?? item.a, 450),
            }))
            .filter((item) => item.question && item.answer)
            .slice(0, 5)
        : [];
      if (!faqs.length) continue;
      seen.add(field);
      result.push({
        field,
        label: labels[field],
        reason: cleanText(obj.reason, 220) || undefined,
        value: faqs,
      });
      continue;
    }

    const maxLen =
      field === "publicationTitle"
        ? 110
        : field === "durationSchedule" || field === "highlightBenefit"
          ? 200
          : field === "providerDescription"
            ? 600
            : 500;
    const textVal = cleanText(obj.value, maxLen);
    if (!textVal) continue;
    seen.add(field);
    result.push({
      field,
      label: labels[field],
      reason: cleanText(obj.reason, 220) || undefined,
      value: textVal,
    });
  }

  return result;
}

function buildSmartFallback(params: {
  mode: string;
  targetField: string;
  userMessage: string;
  ctx: FormContextInput;
  locale: "es" | "en" | "pt" | "it";
  websiteExcerpt: string;
}): { reply: string; suggestions: AssistantSuggestion[] } {
  const { mode, targetField, userMessage, ctx, locale, websiteExcerpt } = params;
  const labels = FIELD_LABELS[locale] || FIELD_LABELS.es;
  const brand = cleanText(ctx.profileName, 80) || "Nuestro equipo";
  const category = cleanText(ctx.selectedCategory, 100) || "experiencias internacionales";
  const dest = cleanText(ctx.destinationCountry, 80) || "tu próximo destino";
  const cityPart = cleanText(ctx.city, 60) ? `, ${cleanText(ctx.city, 60)}` : "";
  const title = cleanText(ctx.publicationTitle, 100) || `${category} en ${dest}`;
  const baseDesc = cleanText(ctx.description, 450);
  const hint = cleanText(userMessage, 320);

  const makeField = (field: AssistantFieldKey): AssistantSuggestion => {
    switch (field) {
      case "publicationTitle":
        return {
          field,
          label: labels[field],
          reason: "Título claro con propuesta de valor y destino para captar más clics.",
          value: cleanText(
            hint && hint.length >= 12 && hint.length <= 95
              ? hint
              : `${category} en ${dest}${cityPart} con acompañamiento personalizado`,
            100,
          ),
        };
      case "description": {
        const extra = hint ? ` ${hint}` : "";
        const webHint = websiteExcerpt ? " Contamos con información oficial verificada y atención dedicada." : "";
        return {
          field,
          label: labels[field],
          reason: "Redacción más clara, orientada a beneficios para viajeros con propósito.",
          value: cleanText(
            `${baseDesc || `En ${brand} te acompañamos en ${category} en ${dest}${cityPart}.`}${extra}${webHint} Brindamos asesoramiento claro desde el primer contacto para que planifiques tu viaje con seguridad.`,
            500,
          ),
        };
      }
      case "included":
        return {
          field,
          label: labels[field],
          reason: "Detalla entregables concretos para generar mayor confianza.",
          value: cleanText(
            hint
              ? `• ${hint}\n• Acompañamiento personalizado antes y durante tu estadía en ${dest}.\n• Atención en ${ctx.languages?.length ? ctx.languages.join(", ") : "tu idioma"} y seguimiento paso a paso.`
              : `• Asesoramiento inicial y evaluación de tu perfil.\n• Gestión y acompañamiento en ${category} en ${dest}${cityPart}.\n• Soporte continuo y guía práctica para tu llegada.`,
            500,
          ),
        };
      case "notIncluded":
        return {
          field,
          label: labels[field],
          reason: "Aclara expectativas desde el inicio y evita consultas repetitivas.",
          value: cleanText(
            hint || `• Pasajes aéreos internacionales y seguro médico de viaje (salvo contratación aparte).\n• Tasas oficiales o documentación personal a cargo del viajero.`,
            500,
          ),
        };
      case "providerDescription":
        return {
          field,
          label: labels[field],
          reason: "Presentación profesional que refuerza la credibilidad de tu marca.",
          value: cleanText(
            `${brand} se especializa en ${category} para viajeros con destino a ${dest}${cityPart}. ${hint || "Acompañamos a cada persona de forma transparente y personalizada para que aproveche al máximo su experiencia internacional."}`,
            580,
          ),
        };
      case "durationSchedule":
        return {
          field,
          label: labels[field],
          reason: "Responde rápido cuándo se puede iniciar y cuánto dura.",
          value: cleanText(hint || "Inicios flexibles todo el año · Duración adaptable según tu plan de viaje", 180),
        };
      case "highlightBenefit":
        return {
          field,
          label: labels[field],
          reason: "Destaca una ventaja rápida que te diferencia de otras opciones.",
          value: cleanText(hint || "Primera consulta orientativa sin cargo y seguimiento personalizado", 180),
        };
      case "howToStartSteps":
        return {
          field,
          label: labels[field],
          reason: "Explica el proceso en 3 pasos simples para aumentar consultas.",
          value: [
            `Escribinos contándonos tu objetivo y fecha estimada de viaje a ${dest}.`,
            "Revisamos tu perfil, requisitos y te enviamos una propuesta clara a medida.",
            "Confirmás tu lugar y te acompañamos en cada paso hasta comenzar.",
          ],
        };
      case "faqs":
        return {
          field,
          label: labels[field],
          reason: "Resuelve las dudas más comunes y mejora las respuestas del buscador IA.",
          value: [
            {
              question: `¿Quiénes pueden acceder a ${title}?`,
              answer: `Está pensado para viajeros interesados en ${category} en ${dest}. Al consultarnos validamos tu perfil y pasaporte.`,
            },
            {
              question: "¿Con cuánta anticipación conviene consultar?",
              answer: "Recomendamos iniciar las consultas entre 1 y 3 meses antes de tu fecha estimada de viaje para asegurar disponibilidad.",
            },
            {
              question: "¿Cómo es el acompañamiento una vez que confirmo?",
              answer: `Te acompañamos paso a paso por nuestros canales de contacto en ${ctx.languages?.length ? ctx.languages.join(", ") : "español"} antes y durante tu experiencia.`,
            },
          ],
        };
    }
  };

  if (mode === "chat") {
    const msgLower = hint.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
    const isShortGreeting = /^(hola|buenas|buen dia|buenas tardes|buenas noches|hey|hi|hello|que tal|como estas)[!.,\s?]*$/.test(msgLower);
    if (isShortGreeting) {
      return {
        reply: "¡Hola! Contame qué ofrecés o qué parte de tu publicación querés mejorar (por ejemplo: título, descripción, qué incluye, pasos o preguntas frecuentes) y te armo una propuesta lista para aplicar con tu OK.",
        suggestions: [],
      };
    }

    if (/calific|puedo publicar|sirve para|aceptan|requisitos para publicar/.test(msgLower)) {
      return {
        reply: "En TravelGrin califican propuestas reales para viajeros con propósito (estudios, migraciones y visas, trabajo, alojamiento, salud, negocios o acompañamiento en destino), tanto si ofrecés el servicio directo como si sos intermediario verificado. Si me contás brevemente qué ofrecés, te digo cómo encajarlo y te redacto un borrador.",
        suggestions: [],
      };
    }

    if (/precio|cuanto sale|cuanto cuesta|destacado|gratis|plan|pago|cupon/.test(msgLower) && !/(agrega|pone|cambia|mejora|redacta|escribi)/.test(msgLower)) {
      return {
        reply: "Podés publicar gratis (visible 60 días con 1 foto y datos clave) o elegir Destacado (aparece primero, 120 días, galería hasta 5 fotos, logo, múltiples sedes, pasos y FAQs). Antes de pasar al pago siempre ves una Vista Previa completa para revisar todo.",
        suggestions: [],
      };
    }

    // Detect specific field(s) mentioned in natural language
    const detectedFields: AssistantFieldKey[] = [];
    if (/\btitulo\b|\btitle\b/.test(msgLower)) detectedFields.push("publicationTitle");
    if (/\bdescripcion\b|\bresumen\b|\bcontanos\b|\btexto principal\b/.test(msgLower)) detectedFields.push("description");
    if (/\bno incluye\b|\bexcluye\b|\bexcluido\b/.test(msgLower)) detectedFields.push("notIncluded");
    if (/(?<!\bno )\bincluye\b|\bque ofrece\b|\bservicios incluidos\b/.test(msgLower)) detectedFields.push("included");
    if (/\bsobre nosotros\b|\bsobre el oferente\b|\bquienes somos\b|\btrayectoria\b|\bmi marca\b/.test(msgLower)) detectedFields.push("providerDescription");
    if (/\bduracion\b|\bfechas?\b|\bcuando empieza\b|\binicios?\b/.test(msgLower)) detectedFields.push("durationSchedule");
    if (/\bbeneficio\b|\bdescuento\b|\bdiferencial\b|\bventaja\b/.test(msgLower)) detectedFields.push("highlightBenefit");
    if (/\bpasos?\b|\bcomo empezar\b|\bproceso\b/.test(msgLower)) detectedFields.push("howToStartSteps");
    if (/\bfaq\b|\bpreguntas?\b|\bfrecuentes\b/.test(msgLower)) detectedFields.push("faqs");

    if (detectedFields.length > 0) {
      const uniqueDetected = Array.from(new Set(detectedFields)).filter((f) =>
        ctx.step === "basic" ? f === "publicationTitle" || f === "description" : true,
      );
      if (uniqueDetected.length > 0) {
        return {
          reply: `Entendido. Te armé una propuesta según lo que me pediste para ${uniqueDetected.map((f) => `"${labels[f]}"`).join(" y ")}. Si te gusta, tocá "Aplicar cambio":`,
          suggestions: uniqueDetected.slice(0, 4).map(makeField),
        };
      }
    }

    // If user wrote a description/pitch or refinement instruction (e.g. "hacelo mas corto", "ofrezco asesorias de visa en España")
    const isShortenRequest = /mas corto|acorta|resumi|breve|conciso/.test(msgLower);
    if (isShortenRequest && baseDesc) {
      const shortened = baseDesc.length > 220 ? `${baseDesc.slice(0, 210).trim().replace(/[,\s]+$/, "")}.` : baseDesc;
      return {
        reply: "Te preparé una versión más corta y directa de tu descripción. Si te convence, tocá \"Aplicar cambio\":",
        suggestions: [
          {
            field: "description",
            label: labels.description,
            reason: "Versión más breve y fácil de leer.",
            value: shortened,
          },
        ],
      };
    }

    const fallbackTarget: AssistantFieldKey =
      targetField && ALLOWED_FIELDS.has(targetField as AssistantFieldKey)
        ? (targetField as AssistantFieldKey)
        : "description";
    const chosen: AssistantFieldKey[] =
      ctx.step === "basic" && !ctx.publicationTitle
        ? ["publicationTitle", "description"]
        : [fallbackTarget];
    return {
      reply: `¡Perfecto! Con lo que me contaste te armé esta propuesta para ${chosen.map((f) => `"${labels[f]}"`).join(" y ")}. Revisala y tocá "Aplicar cambio" si querés usarla:`,
      suggestions: chosen.map(makeField),
    };
  }

  if (mode === "review_all" || mode === "from_website" || targetField === "all") {
    const missingOrWeak: AssistantFieldKey[] = [];
    if (!ctx.publicationTitle || ctx.publicationTitle.trim().length < 18) missingOrWeak.push("publicationTitle");
    if (!ctx.description || ctx.description.trim().length < 90) missingOrWeak.push("description");
    if (ctx.step !== "basic") {
      if (!ctx.included || ctx.included.trim().length < 40) missingOrWeak.push("included");
      if (!ctx.providerDescription || ctx.providerDescription.trim().length < 40) missingOrWeak.push("providerDescription");
      if (!ctx.highlightBenefit) missingOrWeak.push("highlightBenefit");
      if (!ctx.howToStartSteps || ctx.howToStartSteps.length === 0) missingOrWeak.push("howToStartSteps");
      if (!ctx.faqs || ctx.faqs.length === 0) missingOrWeak.push("faqs");
    }
    const picked = (missingOrWeak.length ? missingOrWeak : (ctx.step === "basic" ? ["publicationTitle", "description"] : ["publicationTitle", "description", "included", "faqs"])) as AssistantFieldKey[];
    const suggestions = picked.slice(0, 5).map(makeField);
    return {
      reply:
        mode === "from_website"
          ? "Revisé tu información y tu web. Te preparé estas propuestas listas para aplicar solo en los campos que vos apruebes:"
          : "Revisé toda tu publicación y armé propuestas para completar y potenciar los puntos clave. Aceptá solo las que te gusten:",
      suggestions,
    };
  }

  const resolvedField = ALLOWED_FIELDS.has(targetField as AssistantFieldKey)
    ? (targetField as AssistantFieldKey)
    : "description";
  return {
    reply: `Te preparé una propuesta optimizada para "${labels[resolvedField]}". Si te gusta, tocá "Aplicar cambio" para actualizarlo al instante.`,
    suggestions: [makeField(resolvedField)],
  };
}

export async function POST(request: Request) {
  try {
    // 1. Bearer automation auth
    const bearer = extractBearerToken(request);
    let isAuthorizedAdmin = false;
    if (bearer) {
      const automation = await authenticateAutomationRequest(request);
      if (automation.kind === "error") return automation.response;
      if (automation.kind === "authorized") isAuthorizedAdmin = true;
    }

    // 2. Admin cookie session
    if (!isAuthorizedAdmin) {
      const admin = await getAdminFromCookie(request);
      if (admin) isAuthorizedAdmin = true;
    }

    // 3. Public ModalOferente visitors: strict origin, header & shared rate limits
    if (!isAuthorizedAdmin) {
      const ua = request.headers.get("user-agent") || "";
      const assistantContext = (request.headers.get("x-tg-assistant-context") || "").trim().toLowerCase();
      if (!isAllowedBrowserOrigin(request) || assistantContext !== "modal-oferente" || !ua || OBVIOUS_BOT_UA.test(ua)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      const ipLimited = await rateLimitShared(request, "generate_description_public", 15, 5 * 60_000);
      if (ipLimited) return ipLimited;

      const globalLimited = await rateLimitSharedGlobal("generate_description_global", 240, 60 * 60_000);
      if (globalLimited) return globalLimited;
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const locale = cleanLocale(body.language ?? body.locale);
    const mode = cleanText(body.mode, 30) || "improve_field";
    const targetField = cleanText(body.targetField ?? body.fieldTarget, 40) || "description";
    const userMessage = cleanText(body.userMessage, 1200);
    const chatHistory: ChatHistoryItem[] = Array.isArray(body.chatHistory)
      ? body.chatHistory
          .filter((item) => item && typeof item === "object")
          .map((item: any): ChatHistoryItem => ({
            role: item.role === "user" ? "user" : "assistant",
            content: cleanText(item.content, 500),
          }))
          .filter((item) => Boolean(item.content))
          .slice(-8)
      : [];

    const rawCtx = (body.formContext && typeof body.formContext === "object" ? body.formContext : {}) as Record<string, unknown>;
    const ctx: FormContextInput = {
      publicationTitle: cleanText(rawCtx.publicationTitle ?? body.publicationTitle, 140),
      profileName: cleanText(rawCtx.profileName ?? body.profileName, 120),
      typeProfile: cleanText(rawCtx.typeProfile ?? body.typeProfile, 120),
      selectedCategory: cleanText(rawCtx.selectedCategory ?? body.selectedCategory, 180),
      actingAs: cleanText(rawCtx.actingAs ?? body.actingAs, 80),
      destinationCountry: cleanText(rawCtx.destinationCountry ?? body.destinationCountry, 100),
      city: cleanText(rawCtx.city, 100),
      languages: Array.isArray(rawCtx.languages) ? rawCtx.languages.map((v) => cleanText(v, 40)).filter(Boolean).slice(0, 10) : [],
      description: cleanText(rawCtx.description ?? body.currentDescription ?? body.baseDescription, 600),
      included: cleanText(rawCtx.included, 600),
      notIncluded: cleanText(rawCtx.notIncluded, 600),
      providerDescription: cleanText(rawCtx.providerDescription, 700),
      durationSchedule: cleanText(rawCtx.durationSchedule, 220),
      highlightBenefit: cleanText(rawCtx.highlightBenefit, 220),
      howToStartSteps: Array.isArray(rawCtx.howToStartSteps)
        ? rawCtx.howToStartSteps.map((v) => cleanText(v, 220)).filter(Boolean).slice(0, 3)
        : [],
      faqs: Array.isArray(rawCtx.faqs)
        ? rawCtx.faqs
            .filter((v) => v && typeof v === "object")
            .map((v: any) => ({ question: cleanText(v.question, 180), answer: cleanText(v.answer, 450) }))
            .filter((v) => v.question || v.answer)
            .slice(0, 5)
        : [],
      website: cleanText(rawCtx.website ?? body.website, 400),
      filterLabels: Array.isArray(rawCtx.filterLabels)
        ? rawCtx.filterLabels.map((v) => cleanText(v, 60)).filter(Boolean).slice(0, 20)
        : [],
      priceSummary: cleanText(rawCtx.priceSummary, 120),
      step: rawCtx.step === "featured" || rawCtx.step === "preview" ? rawCtx.step : "basic",
    };

    const websiteExcerpt = mode === "from_website" && ctx.website
      ? await fetchSafeWebsiteExcerpt(ctx.website)
      : "";

    const langName = locale === "en" ? "English" : locale === "pt" ? "Portuguese" : locale === "it" ? "Italian" : "Spanish (Rioplatense/neutral clear Spanish)";
    const allowedFieldsForStep: AssistantFieldKey[] =
      ctx.step === "basic"
        ? ["publicationTitle", "description"]
        : [
            "publicationTitle",
            "description",
            "included",
            "notIncluded",
            "providerDescription",
            "durationSchedule",
            "highlightBenefit",
            "howToStartSteps",
            "faqs",
          ];

    const systemPrompt = [
      `You are TravelGrin's warm, smart conversational publication assistant helping a service provider in ${langName}.`,
      `You MUST truly read and understand the provider's message and conversation history.`,
      `Return ONLY valid JSON with this exact shape:`,
      `{"reply":"natural helpful reply in ${langName} answering the provider directly","suggestions":[{"field":"<field>","reason":"short reason in ${langName}","value":<string | string[] | [{question,answer}]>}]}`,
      `Allowed field names for this step: ${allowedFieldsForStep.join(", ")}.`,
      `Rules:`,
      `- NEVER invent fake certifications, fake prices, or fake legal guarantees not implied by the provider's info.`,
      `- Respect max lengths: publicationTitle <= 95 chars, description <= 480 chars, included <= 480 chars, notIncluded <= 480 chars, providerDescription <= 580 chars, durationSchedule <= 180 chars, highlightBenefit <= 180 chars.`,
      `- For "howToStartSteps", value MUST be an array of 3 short clear strings.`,
      `- For "faqs", value MUST be an array of 3 to 4 objects {"question":"...","answer":"..."}.`,
      `- If mode is "improve_field", return 1 suggestion for the requested targetField.`,
      `- If mode is "review_all" or "from_website", return 2 to 5 high-impact suggestions for missing or improvable fields.`,
      `- If mode is "chat":`,
      `  * If the provider greets you or asks a question (e.g. about eligibility, plans, how TravelGrin works, advice), answer clearly and helpfully in "reply" and set "suggestions": [].`,
      `  * If the provider describes their service or asks you to write, change, shorten, expand, or fix specific field(s) (e.g. "cambiá el título a...", "hacelo más corto", "agregá que incluye traslado", "armame 3 FAQs"), understand the exact intent and return 1 to 4 targeted "suggestions" ONLY for the relevant field(s).`,
      `  * Never ignore what the provider wrote; always reference their exact request in "reply".`,
    ].join("\n");

    const userPrompt = JSON.stringify(
      {
        mode,
        targetField,
        userMessage: userMessage || "(no extra instruction; use current form context)",
        currentForm: ctx,
        ...(websiteExcerpt ? { websiteExcerpt } : {}),
      },
      null,
      2,
    );

    let generatedWith: "openai" | "gemini" | "anthropic" | "smart-fallback" = "smart-fallback";
    let parsedAi: Record<string, unknown> | null = null;

    const openAiRaw = await callOpenAiAssistant(systemPrompt, chatHistory, userPrompt);
    if (openAiRaw) {
      parsedAi = extractJsonObject(openAiRaw);
      if (parsedAi) generatedWith = "openai";
    }
    if (!parsedAi) {
      const geminiRaw = await callGeminiAssistant(systemPrompt, chatHistory, userPrompt);
      if (geminiRaw) {
        parsedAi = extractJsonObject(geminiRaw);
        if (parsedAi) generatedWith = "gemini";
      }
    }
    if (!parsedAi) {
      const anthropicRaw = await callAnthropicAssistant(systemPrompt, chatHistory, userPrompt);
      if (anthropicRaw) {
        parsedAi = extractJsonObject(anthropicRaw);
        if (parsedAi) generatedWith = "anthropic";
      }
    }

    let reply = "";
    let suggestions: AssistantSuggestion[] = [];

    if (parsedAi) {
      reply = cleanText(parsedAi.reply, 600);
      suggestions = sanitizeSuggestions(parsedAi.suggestions, locale).filter((s) =>
        allowedFieldsForStep.includes(s.field),
      );
    }

    if (!parsedAi || (!reply && !suggestions.length) || (mode !== "chat" && suggestions.length === 0)) {
      const fb = buildSmartFallback({ mode, targetField, userMessage, ctx, locale, websiteExcerpt });
      if (!reply) reply = fb.reply;
      if (!suggestions.length) {
        suggestions = fb.suggestions.filter((s) => allowedFieldsForStep.includes(s.field));
      }
      if (!parsedAi) generatedWith = "smart-fallback";
    }

    const primaryTextSuggestion = suggestions.find((s) => typeof s.value === "string");
    const compatDescription = primaryTextSuggestion ? String(primaryTextSuggestion.value) : "";

    return Response.json({
      ok: true,
      reply,
      suggestions,
      description: compatDescription,
      characterCount: compatDescription.length,
      generatedWith,
      usedWebsite: Boolean(websiteExcerpt),
    });
  } catch (error) {
    console.error("Error in generate-description assistant:", error);
    return Response.json(
      { ok: false, error: "No se pudo generar la sugerencia. Intentá nuevamente." },
      { status: 500 },
    );
  }
}

export async function GET() {
  return Response.json({ error: "Method not allowed. Use POST." }, { status: 405 });
}
