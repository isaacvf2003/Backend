import { safeFetchExternalUrl } from "@/app/api/_lib/security";
export * from "./smartSearchClient";

export interface SanitizedSuggestionItem {
  id: string;
  title: string;
  originalTitle?: string;
  city: string | null;
  country: string | null;
  category: string | null;
  primaryGroupKey: string | null;
}

export interface PublicationLocationInspection {
  hasExplicitAddress: boolean;
  hasHeadquartersList: boolean;
  hasMapUrl: boolean;
  hasAnyLocationDetail: boolean;
  matchesRequestedCity: boolean;
  addressesSummary: string[];
}

export interface OfficialWebScrapeResult {
  ok: boolean;
  url: string;
  textSnippet: string;
  extractedAddresses: string[];
  subpageChecked?: string;
  evidencePages?: Array<{url:string; text:string}>;
  fetchedAt: number;
}

export type OfficialWebStatus = "verified" | "not_confirmed" | "no_website" | "unreachable";
export type AddressVerificationStatus = "verified_in_pub" | "verified_in_web" | "missing" | "not_requested";

export interface LivePreviewResultItem {
  id: string;
  title: string;
  publisherName: string | null;
  city: string | null;
  country: string | null;
  category: string | null;
  primaryGroupKey: string | null;
  hasWebsite: boolean;
  officialWebStatus: OfficialWebStatus;
  officialWebEvidence: string;
  addressStatus: AddressVerificationStatus;
  addressSummary: string[];
  score: number;
}

const SCRAPE_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_SCRAPE_CACHE_SIZE = 400;
const MAX_HTML_BYTES = 150_000;
const MAX_REDIRECTS = 2;

const globalScrapeStore = globalThis as typeof globalThis & {
  __travelgrinSafeScrapeCache?: Map<string, OfficialWebScrapeResult>;
};

function getSafeScrapeCache(): Map<string, OfficialWebScrapeResult> {
  if (!globalScrapeStore.__travelgrinSafeScrapeCache) {
    globalScrapeStore.__travelgrinSafeScrapeCache = new Map();
  }
  return globalScrapeStore.__travelgrinSafeScrapeCache;
}

function setBoundedCache(key: string, value: OfficialWebScrapeResult) {
  const cache = getSafeScrapeCache();
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > MAX_SCRAPE_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

/**
 * The publication's dedicated website is authoritative for source selection.
 * Only when it is absent, consider a public URL in its visible descriptions.
 * Never follow internal scraper prompts or arbitrary hidden metadata.
 * All actual requests still go through safeFetchExternalUrl (SSRF guard).
 */
export function resolvePublicationVerificationSource(pub: any): {url:string; source:"website"|"description"} | null {
  const asUrl = (value: unknown, allowBare = false): string => {
    if (typeof value !== "string") return "";
    let raw = value.trim().replace(/&amp;/gi, "&").replace(/[.,;!?]+$/, "");
    if (allowBare && /^(?:www\.)?[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:[/?#]|$)/i.test(raw)) raw = "https://" + raw;
    try {
      const url = new URL(raw);
      if (!["http:","https:"].includes(url.protocol) || url.username || url.password || (url.port && !["80","443"].includes(url.port))) return "";
      url.hash = "";
      return url.href.length <= 500 ? url.href : "";
    } catch { return ""; }
  };
  const dedicated = [pub?.website,pub?.fields?.website].filter(v=>typeof v==="string"&&v.trim());
  if (dedicated.length) {
    for(const value of dedicated) {
      const url = asUrl(value,true);
      if(url) return {url,source:"website"};
    }
    // A populated but malformed website must not cause a different link to
    // be treated as the official one.
    return null;
  }
  const blocks = Array.isArray(pub?.fields?.extraDescriptions) ? pub.fields.extraDescriptions : [];
  const visible = [pub?.description,...Object.values(pub?.descriptionI18n||{}),
    ...blocks.flatMap((block:any)=>typeof block==="string"?[block]:[block?.body,block?.description,...Object.values(block?.bodyI18n||{})])];
  for(const value of visible) {
    if(typeof value!=="string") continue;
    for(const match of value.slice(0,20000).matchAll(/(?:https?:\/\/|www\.)[^\s<>"'`\])}]+/gi)) {
      const url=asUrl(match[0],true);
      if(!url) continue;
      const host=new URL(url).hostname.toLowerCase();
      if(/(?:^|\.)(?:facebook\.com|instagram\.com|linkedin\.com|tiktok\.com|youtube\.com|youtu\.be|whatsapp\.com|wa\.me|t\.me|x\.com|twitter\.com|maps\.google\.com|maps\.app\.goo\.gl)$/.test(host)) continue;
      return {url,source:"description"};
    }
  }
  return null;
}

export function escapeRegExpSafe(str: string): string {
  return String(str ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizePlainText(input: unknown): string {
  return String(input ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function decodeBasicHtmlEntities(str: string): string {
  return String(str ?? "")
    .replace(/&#8211;|&ndash;/gi, "-")
    .replace(/&#8212;|&mdash;/gi, "-")
    .replace(/&#8216;|&#8217;|&lsquo;|&rsquo;|&#039;/gi, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|&quot;/gi, '"')
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code < 127 ? String.fromCharCode(code) : " ";
    });
}

export function sanitizeSuggestionText(raw: unknown, maxLength = 88): string {
  const withoutTags = decodeBasicHtmlEntities(String(raw ?? ""))
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!withoutTags) return "";
  if (withoutTags.length <= maxLength) return withoutTags;

  const sliced = withoutTags.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > 24 ? sliced.slice(0, lastSpace) : sliced).trim();
}

export function pickLocalizedField(
  i18nObj: unknown,
  locale: string,
  fallback: unknown
): string {
  if (i18nObj && typeof i18nObj === "object" && !Array.isArray(i18nObj)) {
    const rec = i18nObj as Record<string, unknown>;
    const preferred = rec[locale];
    if (typeof preferred === "string" && preferred.trim()) return preferred;
    const base = rec.es;
    if (typeof base === "string" && base.trim()) return base;
  }
  return String(fallback ?? "");
}

function seededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  const rand = seededPrng(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function isInvalidOrPlaceholderPublication(pub: any): boolean {
  const title = sanitizeSuggestionText(pub?.title, 120);
  const normTitle = normalizePlainText(title);
  if (!normTitle || normTitle.length < 4) return true;
  if (
    /^sin[\s_]*datos$/i.test(title) ||
    normTitle === "sin datos" ||
    normTitle.includes("sin datos") ||
    normTitle.includes("estado sin datos")
  ) {
    return true;
  }

  const catNorm = normalizePlainText(pub?.category);
  if (catNorm === "home how it works") return true;

  if (pub?.expiration) {
    const exp = new Date(pub.expiration);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() < Date.now()) {
      return true;
    }
  }
  return false;
}

function capitalizeFirst(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function extractKnownCity(text: string, fallbackCity?: string | null): string {
  const norm = normalizePlainText(text);
  if (/\bbuenos\s*aires\b|\bcaba\b/.test(norm)) return "Buenos Aires";
  if (/\bcordoba\b/.test(norm)) return "Córdoba";
  if (/\bmendoza\b/.test(norm)) return "Mendoza";
  if (/\brosario\b/.test(norm)) return "Rosario";
  if (/\bsalta\b/.test(norm)) return "Salta";
  if (/\bbariloche\b/.test(norm)) return "Bariloche";
  if (/\bla\s*plata\b/.test(norm)) return "La Plata";
  if (/\bmar\s*del\s*plata\b/.test(norm)) return "Mar del Plata";
  return fallbackCity ? capitalizeFirst(fallbackCity) : "";
}

function cleanDanglingEnds(text: string): string {
  let res = text.replace(/[-–—|:,;]+$/, "").trim();
  for (let i = 0; i < 3; i += 1) {
    const next = res
      .replace(/\s+(con|de|en|para|y|el|la|los|las|un|una|del|al|o|sin|por|tu|tus|mi|mis|su|sus|nuestro|nuestra|a|e)$/i, "")
      .replace(/[-–—|:,;]+$/, "")
      .trim();
    if (next === res) break;
    res = next;
  }
  return res;
}

/**
 * Transforms rigid or formal corporate/marketing publication titles into natural,
 * human casual search intents ("Quiero...", "Busco...", "Estoy buscando...", "Cómo tramitar...")
 * based on the user's requested locale and destination context.
 */
export function toCasualConversationalSuggestion(
  rawTitle: string,
  locale = "es",
  context?: {
    city?: string | null;
    country?: string | null;
    category?: string | null;
    primaryGroupKey?: string | null;
  }
): string {
  const loc = ["es", "en", "pt", "it"].includes(locale) ? locale : "es";
  const clean = sanitizeSuggestionText(rawTitle, 120);
  if (!clean || clean.length < 3) return clean;

  const norm = normalizePlainText(clean);

  // If already phrased as a first-person user query, keep it clean
  if (
    /^(quiero|busco|estoy buscando|necesito|quisiera|como tramitar|como sacar|como hacer)\b/i.test(clean) ||
    /^(i want|looking for|i need|how to)\b/i.test(clean) ||
    /^(quero|estou procurando|preciso|como tirar)\b/i.test(clean) ||
    /^(vorrei|cerco|ho bisogno|come fare)\b/i.test(clean)
  ) {
    return capitalizeFirst(clean);
  }

  const city = extractKnownCity(clean, context?.city);
  const country = context?.country ? capitalizeFirst(context.country) : "";
  const place = city || country;
  const placeSuffix = place ? ` en ${place}` : "";

  // 1. Asylum / Refugee / Legal Protection
  if (/(asilo|refugio|refugiad|solicitantes\s+de\s+asilo)/i.test(norm)) {
    if (loc === "en") return `Looking for legal assistance for asylum or refugee${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Estou procurando assistência para asilo ou refúgio${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Sto cercando assistenza per asilo o rifugio${place ? ` a ${place}` : ""}`;
    return `Estoy buscando ayuda legal para asilo o refugio${placeSuffix}`;
  }

  // 2. Family reunification / residency by family
  if (/(reunificacion\s+familiar|familiar\s+argentino)/i.test(norm)) {
    if (loc === "en") return `How to get residency by family reunification${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Como tirar residência por reunião familiar${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Come fare la residenza per ricongiungimento familiare${place ? ` in ${place}` : ""}`;
    return `Cómo tramitar la residencia por reunificación familiar${placeSuffix}`;
  }

  // 3. Hiring staff / Employer of record / Local law without branch
  if (/(contrata\s+empleados|contrata\s+personal|sin\s+necesidad\s+de\s+filial|cumpliendo\s+la\s+ley\s+local)/i.test(norm)) {
    if (loc === "en") return "How to hire staff in Argentina without a local branch";
    if (loc === "pt") return "Como contratar funcionários na Argentina sem filial";
    if (loc === "it") return "Come assumere personale in Argentina senza filiale";
    return "Cómo contratar empleados en Argentina sin filial";
  }

  // 4. Apostille / Legalization / Official Documents
  if (/(apostill|legaliz|documentos\s+argentinos|validez\s+internacional)/i.test(norm)) {
    if (loc === "en") return "How to apostille and legalize documents";
    if (loc === "pt") return "Como apostilar e legalizar documentos";
    if (loc === "it") return "Come apostillare e legalizzare documenti";
    return "Cómo apostillar y legalizar mis documentos";
  }

  // 5. Telephony / eSIM / Mobile Data / Connectivity
  if (/(esim|chip|datos\s+moviles|telefonia|sim\s*card|roaming|conectividad|gigas)/i.test(norm)) {
    if (loc === "en") return `I need an eSIM or chip with mobile data${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Preciso de um chip ou eSIM com internet móvel${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Ho bisogno di una SIM o eSIM con internet${place ? ` a ${place}` : ""}`;
    return `Necesito un chip o eSIM con internet para viajar${placeSuffix}`;
  }

  // 6. Italian or foreign citizenship
  if (/(ciudadania\s+italiana)/i.test(norm)) {
    if (loc === "en") return "How to apply for Italian citizenship";
    if (loc === "pt") return "Como tirar a cidadania italiana";
    if (loc === "it") return "Come richiedere la cittadinanza italiana";
    return "Cómo tramitar la ciudadanía italiana";
  }

  // 7. Visas / General residency
  if (/(visa|visado|residencia|radicacion|permiso\s+de\s+trabajo|estar\s+legal)/i.test(norm)) {
    if (loc === "en") return `How to get a visa or residency${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Como tirar visto e residência${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Come fare il visto o la residenza${place ? ` a ${place}` : ""}`;
    return `Cómo tramitar la visa y residencia${placeSuffix}`;
  }

  // 8. Specific university / University Kennedy / UBA / etc.
  if (/\buniversidad\s+(kennedy|uba|palermo|belgrano|austral|itba|siglo\s*21|unc|uncuyo)\b/i.test(norm)) {
    const uniMatch = clean.match(/\b(universidad\s+(?:kennedy|uba|palermo|belgrano|austral|itba|siglo\s*21|unc|uncuyo))\b/i);
    const uniName = uniMatch ? uniMatch[1].trim() : "la universidad";
    if (loc === "en") return `Looking to study at ${uniName}`;
    if (loc === "pt") return `Quero estudar na ${uniName}`;
    if (loc === "it") return `Vorrei studiare alla ${uniName}`;
    return `Quiero estudiar en la ${uniName}`;
  }

  // 9. Summer courses / Language & Cultural immersion
  if (/(verano\s+cultural|linguistico|inmersion|espanol\s+en|cursos\s+flexibles)/i.test(norm)) {
    if (loc === "en") return `I want to study Spanish and culture${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero fazer curso de espanhol e cultura${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei studiare spagnolo e cultura${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero hacer un curso de español y conocer la cultura${city ? ` en ${city}` : placeSuffix}`;
  }

  // 10. Internships / Professional Practice / Work Experience
  if (/(pasantia|practica\s+profesional|practicas\s+profesionales|experiencia\s+internacional)/i.test(norm)) {
    if (loc === "en") return `Looking for professional internships${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro estágio profissional${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco stage o tirocinio professionale${city ? ` a ${city}` : placeSuffix}`;
    return `Busco pasantías profesionales${city ? ` en ${city}` : placeSuffix}`;
  }

  // 11. Pymes / Entrepreneurship / Startups / Mentors / Funding
  if (/(pymes|red\s+de\s+pymes|entidades\s+empresarias)/i.test(norm)) {
    if (loc === "en") return "Looking to connect with businesses and entrepreneurs in Argentina";
    if (loc === "pt") return "Quero conectar com empresas e empreendedores na Argentina";
    if (loc === "it") return "Vorrei connettermi con imprese e imprenditori in Argentina";
    return "Busco conectar con pymes y emprendedores en Argentina";
  }
  if (/(emprendimiento|visibiliza|premia\s+tu|mentores|red\s+de\s+apoyo|emprender|incubadora|aceleradora)/i.test(norm)) {
    if (loc === "en") return `Looking for mentorship and support for startups${placeSuffix}`;
    if (loc === "pt") return `Procuro apoio e mentoria para empreender${placeSuffix}`;
    if (loc === "it") return `Cerco supporto e tutoraggio per imprenditori${placeSuffix}`;
    return `Busco apoyo y mentorías para emprender${placeSuffix}`;
  }

  // 12. Teaching / Volunteering / ONG
  if (/(ensena|docente|profesor|escuelas|ninos\s+vulnerables)/i.test(norm)) {
    if (loc === "en") return `I want to volunteer or teach${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Quero fazer voluntariado ou ensinar${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Vorrei fare volontariato o insegnare${place ? ` a ${place}` : ""}`;
    return `Quiero hacer voluntariado o dar clases${placeSuffix}`;
  }
  if (/(voluntariado|voluntario|ong|conservacion|ecologia|planeta|fauna)/i.test(norm)) {
    if (loc === "en") return `Looking for social or environmental volunteering${place ? ` in ${place}` : ""}`;
    if (loc === "pt") return `Procuro voluntariado social ou ambiental${place ? ` em ${place}` : ""}`;
    if (loc === "it") return `Cerco volontariato sociale o ambientale${place ? ` a ${place}` : ""}`;
    return `Busco voluntariado social o ambiental${placeSuffix}`;
  }

  // 13. Sports / Football / Tennis / Gym / Alto rendimiento
  if (/(alto\s*rendimiento|rendimiento\s*deportivo|formacion\s*academica)/i.test(norm)) {
    if (loc === "en") return `Looking for sports and academic development${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro formação esportiva e acadêmica${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco formazione sportiva e accademica${city ? ` a ${city}` : placeSuffix}`;
    return `Busco formación deportiva y académica${city ? ` en ${city}` : placeSuffix}`;
  }
  if (/(futbol|futbolistica|tenis|clubes|entrena)/i.test(norm)) {
    if (loc === "en") return `I want to play or train football${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero treinar ou jogar futebol${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei giocare o allenarmi a calcio${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero entrenar o jugar fútbol${city ? ` en ${city}` : placeSuffix}`;
  }

  // 14. Health / Medical / Obra Social / Prepaga
  if (/(salud|obra\s*social|prepaga|cobertura\s*medica|asistencia\s*medica|hospital|clinica)/i.test(norm)) {
    if (loc === "en") return `Looking for health coverage or medical assistance${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro assistência médica e plano de saúde${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco copertura medica o assistenza sanitaria${city ? ` a ${city}` : placeSuffix}`;
    return `Busco cobertura médica o seguro de salud${city ? ` en ${city}` : placeSuffix}`;
  }

  // 15. Housing / Alquiler / Residencia estudiantil (only when the offer itself is lodging, not volunteering/study/work mentioning lodging)
  const normCategory = normalizePlainText(context?.category ?? "");
  const isNonHousingCategory = /(voluntariad|educaci|emple|deport|salud|migraci|negoci)/i.test(normCategory);
  if (!isNonHousingCategory && /(residencia\s+estudiantil)/i.test(norm)) {
    if (loc === "en") return `Looking for student housing${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro residência estudantil${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco residenza per studenti${city ? ` a ${city}` : placeSuffix}`;
    return `Busco residencia estudiantil${city ? ` en ${city}` : placeSuffix}`;
  }
  if (
    !isNonHousingCategory &&
    !/(voluntariad|hosteleria|hospitalidad|curso|idioma|espanol|estudi|futbol|emple|trabajo)/i.test(norm) &&
    /(alojamiento|hospedaje|alquiler\s+de\s+depto|alquiler\s+de\s+departamento|departamento\s+amoblado|hotel|hostel)/i.test(norm)
  ) {
    if (loc === "en") return `Looking for apartment rental or lodging${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Procuro aluguel de apartamento ou hospedagem${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Cerco affitto o alloggio${city ? ` a ${city}` : placeSuffix}`;
    return `Busco alquiler de departamento o alojamiento${city ? ` en ${city}` : placeSuffix}`;
  }

  // 16. Education / Careers / Study
  if (/(medicina)/i.test(norm)) {
    if (loc === "en") return `I want to study medicine${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero estudar medicina${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei studiare medicina${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero estudiar medicina${city ? ` en ${city}` : placeSuffix}`;
  }
  if (/(administracion|marketing|negocios)/i.test(norm)) {
    if (loc === "en") return `I want to study business and marketing${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero estudar administração e marketing${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei studiare amministrazione e marketing${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero estudiar administración y marketing${city ? ` en ${city}` : placeSuffix}`;
  }
  if (/(futuro\s+profesional|educacion\s+innovadora|estudi|carrera|universidad|facultad|instituto|posgrado|master)/i.test(norm)) {
    if (loc === "en") return `Looking to study at university${city ? ` in ${city}` : placeSuffix}`;
    if (loc === "pt") return `Quero estudar na universidade${city ? ` em ${city}` : placeSuffix}`;
    if (loc === "it") return `Vorrei studiare all'università${city ? ` a ${city}` : placeSuffix}`;
    return `Quiero estudiar una carrera en la universidad${city ? ` en ${city}` : placeSuffix}`;
  }

  // 17. Generic cleaner: remove marketing clichés and convert to first-person
  let stripped = clean
    .replace(/^(impulsa|inicia|descubre|conoce|gana|gana experiencia con|vive|accede|sumate|aprende|realiza|recibe|premia|potencia|conecta|descubrí|impulsá|conocé|viví|aprendé|haz|hacé)\s+(tu|tus|la|el|una|un)?\s*/i, "")
    .replace(/^experiencias?\s+de\s+/i, "")
    .replace(/^servicio\s+integral\s+de\s+/i, "")
    .replace(/^todo\s+lo\s+que\s+necesitas\s+saber\s+sobre\s+/i, "")
    .trim();

  // Convert leading imperative verbs to infinitive
  stripped = stripped
    .replace(/^contrata\b/i, "contratar")
    .replace(/^aprende\b/i, "aprender")
    .replace(/^estudia\b/i, "estudiar")
    .replace(/^entrena\b/i, "entrenar")
    .replace(/^visibiliza\b/i, "visibilizar")
    .replace(/^premia\b/i, "premiar")
    .replace(/^accede\b/i, "acceder");

  stripped = cleanDanglingEnds(stripped);
  if (stripped.length > 55) {
    const cut = stripped.slice(0, 52);
    const lastSp = cut.lastIndexOf(" ");
    stripped = cleanDanglingEnds(lastSp > 20 ? cut.slice(0, lastSp) : cut);
  }

  if (loc === "en") return `Looking for ${stripped.toLowerCase()}`;
  if (loc === "pt") return `Procuro ${stripped.toLowerCase()}`;
  if (loc === "it") return `Cerco ${stripped.toLowerCase()}`;
  return capitalizeFirst(`Busco ${stripped.toLowerCase()}`);
}

/**
 * Builds sanitized, rotating suggestions based on real active publication titles.
 * Never exposes private fields, prompts, or internal metadata.
 */
export function buildRotatingTitleSuggestions(
  publications: any[],
  options: {
    locale?: string;
    query?: string;
    destinationCountry?: string;
    rotateSeed?: number;
    limit?: number;
  } = {}
): SanitizedSuggestionItem[] {
  const locale = ["es", "en", "pt", "it"].includes(String(options.locale || ""))
    ? String(options.locale)
    : "es";
  const query = sanitizeSuggestionText(options.query ?? "", 100);
  const normQuery = normalizePlainText(query);
  const queryTokens = normQuery.split(/\s+/).filter((t) => t.length >= 2);
  const destNorm = normalizePlainText(options.destinationCountry);
  const limit = Math.min(Math.max(Number(options.limit ?? 8), 1), 16);
  // 24-hour rotation: rotates once every 24 hours
  const timeBucket = Math.floor(Date.now() / 86_400_000);
  const seed = Number.isFinite(options.rotateSeed)
    ? timeBucket + Math.trunc(Number(options.rotateSeed))
    : timeBucket;

  const seenNormalizedTitles = new Set<string>();
  const pool: Array<SanitizedSuggestionItem & { matchScore: number; featured: boolean }> = [];

  for (const pub of publications) {
    if (!pub || (pub.status && pub.status !== "active")) continue;
    if (isInvalidOrPlaceholderPublication(pub)) continue;

    const rawTitle = pickLocalizedField(pub.titleI18n, locale, pub.title);
    const cleanTitle = sanitizeSuggestionText(rawTitle, 82);
    const normTitle = normalizePlainText(cleanTitle);
    if (!cleanTitle || normTitle.length < 4) continue;

    const cleanCountry = sanitizeSuggestionText(pub.country, 48) || null;
    const cleanCity = sanitizeSuggestionText(pub.city, 48) || null;
    const cleanCategory = sanitizeSuggestionText(
      pickLocalizedField(pub.categoryI18n, locale, pub.category),
      48
    ) || null;

    const casualTitle = toCasualConversationalSuggestion(cleanTitle, locale, {
      city: cleanCity,
      country: cleanCountry,
      category: cleanCategory,
      primaryGroupKey: pub.primaryGroupKey ? String(pub.primaryGroupKey) : null,
    });
    const normCasual = normalizePlainText(casualTitle);
    if (seenNormalizedTitles.has(normCasual)) continue;

    const fields = (pub.fields && typeof pub.fields === "object" ? pub.fields : {}) as Record<string, any>;
    const destCountries = Array.isArray(fields.destinationCountries)
      ? fields.destinationCountries.map((c: unknown) => normalizePlainText(c))
      : [];
    const travelCountries = Array.isArray(fields.travelDestinations)
      ? fields.travelDestinations.map((d: any) => normalizePlainText(d?.country))
      : [];
    const pubMatchesDest =
      !destNorm ||
      normalizePlainText(cleanCountry).includes(destNorm) ||
      destCountries.some((c: string) => c.includes(destNorm)) ||
      travelCountries.some((c: string) => c.includes(destNorm));

    if (destNorm && !pubMatchesDest) {
      continue;
    }

    let matchScore = 0;
    if (normQuery) {
      const searchSurface = normalizePlainText(
        `${cleanTitle} ${cleanCity ?? ""} ${cleanCountry ?? ""} ${cleanCategory ?? ""} ${pub.publisherName ?? ""}`
      );
      if (normTitle.startsWith(normQuery)) matchScore += 500;
      else if (normTitle.includes(normQuery)) matchScore += 300;
      else if (searchSurface.includes(normQuery)) matchScore += 200;

      let tokenHits = 0;
      for (const tok of queryTokens) {
        if (normTitle.includes(tok)) {
          tokenHits += 1;
          matchScore += 90;
        } else if (searchSurface.includes(tok)) {
          tokenHits += 1;
          matchScore += 45;
        }
      }
      if (queryTokens.length > 0 && tokenHits === 0) {
        continue;
      }
    }

    seenNormalizedTitles.add(normCasual);
    pool.push({
      id: String(pub.id ?? ""),
      title: casualTitle,
      originalTitle: cleanTitle,
      city: cleanCity,
      country: cleanCountry,
      category: cleanCategory,
      primaryGroupKey: pub.primaryGroupKey ? String(pub.primaryGroupKey) : null,
      matchScore: matchScore + (pubMatchesDest ? 25 : 0),
      featured: Boolean(pub.featured),
    });
  }

  if (pool.length === 0) return [];

  if (normQuery) {
    const shuffled = seededShuffle(pool, seed);
    shuffled.sort((a, b) => b.matchScore - a.matchScore);
    return shuffled.slice(0, limit).map(({ matchScore: _m, featured: _f, ...item }) => item);
  }

  const shuffledPool = seededShuffle(pool, seed);
  const picked: SanitizedSuggestionItem[] = [];
  const categoryUsage = new Map<string, number>();

  for (const candidate of shuffledPool) {
    const catKey = normalizePlainText(candidate.category || candidate.primaryGroupKey || "general");
    const count = categoryUsage.get(catKey) ?? 0;
    if (count >= 2 && shuffledPool.length > limit * 2) continue;
    categoryUsage.set(catKey, count + 1);
    picked.push({
      id: candidate.id,
      title: candidate.title,
      originalTitle: candidate.originalTitle,
      city: candidate.city,
      country: candidate.country,
      category: candidate.category,
      primaryGroupKey: candidate.primaryGroupKey,
    });
    if (picked.length >= limit) break;
  }

  if (picked.length < limit) {
    const pickedIds = new Set(picked.map((x) => x.id));
    for (const candidate of shuffledPool) {
      if (pickedIds.has(candidate.id)) continue;
      picked.push({
        id: candidate.id,
        title: candidate.title,
        originalTitle: candidate.originalTitle,
        city: candidate.city,
        country: candidate.country,
        category: candidate.category,
        primaryGroupKey: candidate.primaryGroupKey,
      });
      if (picked.length >= limit) break;
    }
  }

  return picked;
}

/**
 * Detects whether the visitor's search asks about physical headquarters, branches, or street address.
 */
export function detectAddressOrHqIntent(queryRaw: string): boolean {
  const norm = normalizePlainText(queryRaw);
  if (!norm) return false;
  return /\b(sede|sedes|direccion|direcciones|ubicacion|ubicado|ubicada|sucursal|sucursales|donde queda|donde esta|domicilio|calle|avenida|campus|presencial|mapa|address|addresses|headquarter|headquarters|branch|branches|where is|location|indirizzo|sede legale|endereco|onde fica)\b/i.test(
    norm
  );
}

const STREET_ADDRESS_PATTERN =
  /\b(?:av\.?|avenida|calle|bv\.?|boulevard|pasaje|pje\.?|ruta|diagonal|autopista|plaza|street|st\.|ave\.|road|rd\.|rua|via|corso)\s+[a-z0-9áéíóúñ\s.\-]{2,40}\s+\d{1,5}\b/gi;

/**
 * Mini-scrapes a Travelgrin publication's structured & unstructured fields to determine
 * whether it actually contains headquarters (sedes) or street addresses.
 */
export function inspectPublicationLocationAndHq(
  pub: any,
  targetCities: string[] = []
): PublicationLocationInspection {
  const fields = (pub?.fields && typeof pub.fields === "object" ? pub.fields : {}) as Record<string, any>;
  const summaries: string[] = [];
  const seenSummary = new Set<string>();

  const pushSummary = (raw: string) => {
    const clean = sanitizeSuggestionText(raw, 90);
    const key = normalizePlainText(clean);
    if (!clean || !key || seenSummary.has(key)) return;
    seenSummary.add(key);
    summaries.push(clean);
  };

  let hasExplicitAddress = false;
  let hasHeadquartersList = false;
  let hasMapUrl = false;

  const locJson = pub?.location && typeof pub.location === "object" ? (pub.location as Record<string, any>) : null;
  if (locJson) {
    const addr = String(locJson.address ?? locJson.street ?? locJson.formattedAddress ?? "").trim();
    const map = String(locJson.mapUrl ?? locJson.googleMapsUrl ?? "").trim();
    if (addr.length >= 5) {
      hasExplicitAddress = true;
      pushSummary([locJson.city || pub?.city, addr].filter(Boolean).join(" · "));
    }
    if (map && /^https?:\/\//i.test(map)) {
      hasMapUrl = true;
    }
  }

  const fieldAddress = String(fields.locationAddress ?? "").trim();
  if (fieldAddress.length >= 5) {
    hasExplicitAddress = true;
    pushSummary([pub?.city, fieldAddress].filter(Boolean).join(" · "));
  }

  const hqLocations = Array.isArray(fields.headquarterLocations) ? fields.headquarterLocations : [];
  if (hqLocations.length > 0) {
    hasHeadquartersList = true;
    for (const hq of hqLocations) {
      const hqCity = String(hq?.city ?? "").trim();
      const hqCountry = String(hq?.country ?? "").trim();
      const hqAddr = String(hq?.address ?? "").trim();
      const hqMap = String(hq?.mapUrl ?? "").trim();
      if (hqAddr.length >= 5) hasExplicitAddress = true;
      if (hqMap && /^https?:\/\//i.test(hqMap)) hasMapUrl = true;
      const line = [hqCity || hqCountry, hqAddr].filter(Boolean).join(" · ");
      if (line) pushSummary(line);
    }
  }

  const hqInfo = sanitizeSuggestionText(fields.headquartersInfo, 120);
  if (hqInfo.length >= 8) {
    hasHeadquartersList = true;
    pushSummary(hqInfo);
  }

  const extraText = Array.isArray(fields.extraDescriptions)
    ? fields.extraDescriptions.map((e: any) => `${e?.title ?? ""} ${e?.body ?? ""} ${e?.contenido ?? ""}`).join(" ")
    : "";
  const combinedText = `${pub?.description ?? ""} ${extraText} ${fields.scrapedTextContent ?? ""}`;
  const streetMatches = combinedText.match(STREET_ADDRESS_PATTERN) || [];
  if (streetMatches.length > 0) {
    hasExplicitAddress = true;
    for (const match of streetMatches.slice(0, 2)) {
      pushSummary([pub?.city, match].filter(Boolean).join(" · "));
    }
  }

  const allLocationText = normalizePlainText(
    [
      pub?.city,
      pub?.country,
      pub?.headquarterCountry,
      ...summaries,
      ...hqLocations.flatMap((h: any) => [h?.city, h?.country, h?.address]),
    ]
      .filter(Boolean)
      .join(" ")
  );

  const normalizedCities = targetCities.map((c) => normalizePlainText(c)).filter(Boolean);
  const matchesRequestedCity =
    normalizedCities.length === 0 || normalizedCities.some((c) => allLocationText.includes(c));

  const hasAnyLocationDetail = hasExplicitAddress || hasHeadquartersList || hasMapUrl;

  return {
    hasExplicitAddress,
    hasHeadquartersList,
    hasMapUrl,
    hasAnyLocationDetail,
    matchesRequestedCity,
    addressesSummary: summaries.slice(0, 3),
  };
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return -1;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n < 0) return true;
  const ranges: Array<[number, number]> = [
    [0x00000000, 0x00ffffff],
    [0x0a000000, 0x0affffff],
    [0x64400000, 0x647fffff],
    [0x7f000000, 0x7fffffff],
    [0xa9fe0000, 0xa9feffff],
    [0xac100000, 0xac1fffff],
    [0xc0000000, 0xc00000ff],
    [0xc0000200, 0xc00002ff],
    [0xc0a80000, 0xc0a8ffff],
    [0xc6120000, 0xc613ffff],
    [0xe0000000, 0xffffffff],
  ];
  return ranges.some(([start, end]) => n >= start && n <= end);
}

function isIPAddress(str: string): number {
  if (!str) return 0;
  const v4Parts = str.split(".");
  if (v4Parts.length === 4) {
    const isV4 = v4Parts.every((p) => {
      if (!/^\d{1,3}$/.test(p)) return false;
      const n = Number(p);
      return n >= 0 && n <= 255;
    });
    if (isV4) return 4;
  }
  if (str.includes(":") && !/[^0-9a-fA-F:]/.test(str)) {
    return 6;
  }
  return 0;
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = String(ipRaw ?? "").trim().toLowerCase();
  if (!ip) return true;
  const family = isIPAddress(ip);
  if (family === 4) return isPrivateOrReservedIpv4(ip);
  if (family === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("ff")) {
      return true;
    }
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      if (isIPAddress(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
    }
    return false;
  }
  return true;
}

/**
 * Validates external URL and performs DNS resolution to block SSRF attempts against internal/private networks.
 */
export async function validateSafeExternalUrl(rawUrl: string): Promise<URL | null> {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed || trimmed.length > 500) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") return null;

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host === "metadata.google.internal"
  ) {
    return null;
  }

  if (isIPAddress(host)) {
    return isPrivateOrReservedIp(host) ? null : parsed;
  }

  try {
    const dnsPromises = await import("node:dns/promises");
    const records = await Promise.race([
      dnsPromises.lookup(host, { all: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("DNS timeout")), 900)),
    ]);
    if (!Array.isArray(records) || records.length === 0) return null;
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function readBoundedHtml(res: Response, maxBytes: number): Promise<string> {
  const contentType = String(res.headers.get("content-type") ?? "").toLowerCase();
  if (contentType && !contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
    return "";
  }
  if (!res.body) {
    const txt = await res.text();
    return txt.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
      total += Math.min(value.byteLength, remaining);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

async function safeFetchHtml(urlRaw: string, timeoutMs = 1500): Promise<{ finalUrl: string; html: string } | null> {
  try {
    const res = await safeFetchExternalUrl(urlRaw, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; TravelgrinSmartSearchBot/2.1)", Accept: "text/html,application/xhtml+xml" },
    }, timeoutMs, MAX_REDIRECTS);
    if (!res.ok) return null;
    return { finalUrl: res.url || urlRaw, html: await readBoundedHtml(res, MAX_HTML_BYTES) };
  } catch { return null; }
}

function extractHtmlSignals(html: string, baseUrl: string, focusKeywords: string[]) {
  const linkHtml = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  const cleanHtml = linkHtml.replace(/<(nav|footer|header|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");

  const titleMatch = cleanHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
  const metaDescMatch =
    cleanHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
    cleanHtml.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i)?.[1] ||
    "";
  const headings = Array.from(cleanHtml.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi))
    .slice(0, 15)
    .map((m) => sanitizeSuggestionText(m[1], 140));
  const paragraphs = Array.from(cleanHtml.matchAll(/<(?:p|li|tr|article)[^>]*>([\s\S]*?)<\/(?:p|li|tr|article)>/gi))
    .slice(0, 250)
    .map((m) => sanitizeSuggestionText(m[1], 480))
    .filter((t) => t.length > 20 || (t.length >= 4 && focusKeywords.some(k => normalizePlainText(t) === k)));
  const addressTags = Array.from(cleanHtml.matchAll(/<address[^>]*>([\s\S]*?)<\/address>/gi))
    .slice(0, 5)
    .map((m) => sanitizeSuggestionText(m[1], 140))
    .filter((t) => t.length >= 6);

  const jsonLdAddresses: string[] = [];
  const ldMatches = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  ).slice(0, 5);
  for (const m of ldMatches) {
    const rawJson = m[1];
    const street = rawJson.match(/"streetAddress"\s*:\s*"([^"]{4,100})"/i)?.[1];
    const locality = rawJson.match(/"addressLocality"\s*:\s*"([^"]{2,60})"/i)?.[1];
    if (street) {
      const cleanAddr = sanitizeSuggestionText([locality, street].filter(Boolean).join(" · "), 110);
      if (cleanAddr) jsonLdAddresses.push(cleanAddr);
    }
  }

  const inlineStreets = (cleanHtml.replace(/<[^>]+>/g, " ").match(STREET_ADDRESS_PATTERN) || [])
    .slice(0, 3)
    .map((s) => sanitizeSuggestionText(s, 90));

  const extractedAddresses = Array.from(
    new Set([...jsonLdAddresses, ...addressTags, ...inlineStreets].filter(Boolean))
  ).slice(0, 4);

  const hqLinks: string[] = [];
  const offeringLinks: string[] = [];
  const linkScores = new Map<string, number>();
  let baseOrigin = "";
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    baseOrigin = "";
  }

  if (baseOrigin) {
    const anchorMatches = Array.from(linkHtml.matchAll(/<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)).slice(0, 300);
    for (const m of anchorMatches) {
      const href = String(m[1] ?? "").trim();
      const label = normalizePlainText(sanitizeSuggestionText(m[2], 60));
      if (!href || /^(mailto:|tel:|javascript:)/i.test(href)) continue;
      try {
        const resolved = new URL(href, baseUrl);
        if (resolved.origin !== baseOrigin) continue;
        if (resolved.pathname === new URL(baseUrl).pathname) continue;
        const pathAndLabel = normalizePlainText(`${resolved.pathname} ${label}`);
        const relevance = focusKeywords.filter(keyword => pathAndLabel.includes(keyword)).length;
        if (relevance) {
          linkScores.set(resolved.href, relevance);
          if (!offeringLinks.includes(resolved.href)) offeringLinks.push(resolved.href);
        }
        if (/\b(sede|sedes|sucursal|sucursales|campus|contacto|ubicacion|donde estamos|location|address|contact)\b/i.test(pathAndLabel)) {
          if (!hqLinks.includes(resolved.toString())) hqLinks.push(resolved.toString());
        } else if (/\b(carrera|carreras|curso|cursos|programa|programas|servicio|servicios|oferta|facultad|academ|plan|planes|esim)\b/i.test(pathAndLabel)) {
          if (!offeringLinks.includes(resolved.toString())) offeringLinks.push(resolved.toString());
        }
      } catch {
        // ignore invalid href
      }
    }
  }

  offeringLinks.sort((a, b) => (linkScores.get(b) || 0) - (linkScores.get(a) || 0));
  // Keep relevant complete passages ahead of generic institutional content. Do
  // not concatenate a directory of campus addresses into an offering statement.
  const relevant = [...paragraphs].sort((a,b)=>focusKeywords.filter(k=>normalizePlainText(b).includes(k)).length-focusKeywords.filter(k=>normalizePlainText(a).includes(k)).length).slice(0,30);
  const focusedHeadings = headings.filter(text=>focusKeywords.some(k=>normalizePlainText(text).includes(k)));
  const textSnippet = [titleMatch, ...focusedHeadings, metaDescMatch, ...relevant, ...headings]
    .map(text => sanitizeSuggestionText(text, 400)).filter(Boolean).join("\n").slice(0, 4200);

  return { textSnippet, extractedAddresses, hqLinks, offeringLinks };
}

/**
 * SSRF-safe mini-scraper for an oferente's official website.
 * Supports home + up to 1 targeted internal subpage (sedes/contacto or carreras/servicios) with 24h bounded cache.
 */
export async function safeScrapeOfficialWebsite(
  urlRaw: string,
  options: {
    focusKeywords?: string[];
    wantsAddressOrHq?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<OfficialWebScrapeResult> {
  const url = String(urlRaw ?? "").trim();
  const focusKeywords = (options.focusKeywords ?? []).map((k) => normalizePlainText(k)).filter((k) => k.length >= 3);
  const wantsAddressOrHq = Boolean(options.wantsAddressOrHq);
  const timeoutMs = options.timeoutMs ?? 1500;

  if (!url || !/^https?:\/\//i.test(url)) {
    return { ok: false, url, textSnippet: "", extractedAddresses: [], fetchedAt: Date.now() };
  }

  const cacheKey = `evidence-v3|${url}|${wantsAddressOrHq ? "hq" : "gen"}|${focusKeywords.join(",")}`;
  const cache = getSafeScrapeCache();
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SCRAPE_CACHE_TTL_MS) {
    return cached;
  }

  const deadline = Date.now() + Math.min(4500, Math.max(1500, timeoutMs));
  const rootRes = await safeFetchHtml(url, Math.min(2200,timeoutMs));
  if (!rootRes || !rootRes.html) {
    // Do not cache a temporary upstream outage for the normal evidence TTL.
    return {ok:false,url,textSnippet:"",extractedAddresses:[],fetchedAt:Date.now()};
  }
  const rootSignals = extractHtmlSignals(rootRes.html, rootRes.finalUrl, focusKeywords);
  const evidencePages = [{url:rootRes.finalUrl,text:rootSignals.textSnippet}];
  let combinedAddresses = [...rootSignals.extractedAddresses];
  let subpageChecked: string | undefined;
  const origin = new URL(rootRes.finalUrl).origin;
  const visited = new Set([rootRes.finalUrl,url]);
  let next = [...new Set([...(wantsAddressOrHq?rootSignals.hqLinks.slice(0,1):[]),...rootSignals.offeringLinks])];
  let requests=0;
  // At most three internal requests after the root, across two levels.
  // Fetch the career/service page, then a relevant campus/program page.
  for(let depth=0;depth<2&&requests<3&&Date.now()<deadline;depth++){
    const targets=next.filter(link=>!visited.has(link)&&new URL(link).origin===origin).slice(0,depth===0?2:3-requests);
    if(!targets.length) break;
    targets.forEach(link=>visited.add(link));
    requests+=targets.length;
    const responses=await Promise.all(targets.map(link=>safeFetchHtml(link,Math.min(1400,Math.max(1,deadline-Date.now())))));
    next=[];
    for(const res of responses){
      if(!res?.html||new URL(res.finalUrl).origin!==origin)continue;
      const signals=extractHtmlSignals(res.html,res.finalUrl,focusKeywords);
      evidencePages.push({url:res.finalUrl,text:signals.textSnippet});
      combinedAddresses=[...new Set([...combinedAddresses,...signals.extractedAddresses])].slice(0,4);
      subpageChecked=res.finalUrl;
      next.push(...signals.offeringLinks);
    }
  }
  const result: OfficialWebScrapeResult = {
    ok:true,url:rootRes.finalUrl,evidencePages,
    textSnippet:[...evidencePages].reverse().map(page=>page.text).join("\n").slice(0,10000),
    extractedAddresses:combinedAddresses,subpageChecked,fetchedAt:Date.now(),
  };

  setBoundedCache(cacheKey, result);
  return result;
}

/**
 * Evaluates whether the official website confirms the user's query tokens (offering, career, or address/HQ).
 */
export function evaluateOfficialWebConfirmation(
  scrape: OfficialWebScrapeResult,
  queryTokens: string[],
  requiredCareer: string | null | undefined,
  wantsAddressOrHq: boolean
): { status: OfficialWebStatus; evidence: string } {
  if (!scrape.url || !/^https?:\/\//i.test(scrape.url)) {
    return { status: "no_website", evidence: "" };
  }
  if (!scrape.ok || !scrape.textSnippet) {
    return { status: "unreachable", evidence: "" };
  }

  const text = normalizePlainText(scrape.textSnippet);
  const cleanTokens = queryTokens.map((t) => normalizePlainText(t)).filter((t) => t.length >= 3);

  if (requiredCareer) {
    const careerNorm = normalizePlainText(requiredCareer);
    const hasCareer = new RegExp(`\\b${escapeRegExpSafe(careerNorm)}\\b`, "i").test(text);
    const negativeCareerPattern = new RegExp(
      `\\bno\\s+(?:ofrece|dicta|cuenta\\s+con|tiene)\\s+${escapeRegExpSafe(careerNorm)}\\b`,
      "i"
    );
    if (hasCareer && !negativeCareerPattern.test(text)) {
      return {
        status: "verified",
        evidence: `Confirmado "${requiredCareer}" en web oficial`,
      };
    }
    return {
      status: "not_confirmed",
      evidence: `Sin mención confirmada de "${requiredCareer}" en web oficial`,
    };
  }

  if (wantsAddressOrHq && scrape.extractedAddresses.length > 0) {
    return {
      status: "verified",
      evidence: `Sede/dirección detectada en web oficial`,
    };
  }

  const matchedTokens = cleanTokens.filter((t) =>
    new RegExp(`\\b${escapeRegExpSafe(t)}`, "i").test(text)
  );
  const threshold = cleanTokens.length <= 1 ? 1 : Math.ceil(cleanTokens.length * 0.5);

  if (matchedTokens.length >= threshold && matchedTokens.length > 0) {
    return {
      status: "verified",
      evidence: `Oferta confirmada en web oficial (${matchedTokens.slice(0, 3).join(", ")})`,
    };
  }

  return {
    status: "not_confirmed",
    evidence: "Web oficial accesible sin coincidencia directa",
  };
}

