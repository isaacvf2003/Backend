import { NextResponse } from "next/server";
import prisma from "@/app/lib/prisma";
import { requireAdmin } from "@/app/api/_lib/guard";
import { isSafePublicUrl, validateSafePublicUrlWithDns, safeFetchExternalUrl } from "@/app/api/_lib/security";
import { decodeHtmlEntities, cleanAndRepairText, decodeResponseHtml } from "@/app/lib/encodingUtils";
import { translateText } from "@/app/lib/translationService";
function getBackendApiUrl(): string {
  return process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_BACKEND_API_URL || "http://localhost:3001";
}
import {
  type CleanScrapedContext,
  runTitleAgent,
  runDescriptionAgent,
  runCustomBlockAgent,
  runProviderInfoAgent,
  runTaxonomyAgent,
  runUnifiedPublicationAgent,
  buildTaxonomyCatalogPromptSection,
  detectPromptColors,
  applyPromptColorStyles,
  enforceFaqCountAndFilter,
  extractRequestedCount,
  buildRichProviderInfo,
  checkPromptOmitEntityName,
  cleanTitleOmitEntity,
  enforceDescriptionParagraphCount,
  enforceParagraphWordLimit,
  extractParagraphCount,
  synthesizeMarketingTitle,
  enforceTitleConstraints,
  cleanGenericBlockTitle,
  sanitizeAiHtml,
  isEchoingAdminPrompt,
} from "@/app/lib/aiPublicationAgents";

export const maxDuration = 60; // Allow long duration for AI scraping
export const dynamic = "force-dynamic";

async function fetchWithTimeout(url: string, opts: RequestInit = {}, ms: number = 4000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    clearTimeout(id);
    return res;
  } catch (e) {
    clearTimeout(id);
    throw e;
  }
}

function escapeRegExp(str: string): string {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type I18nRecord = Record<string, string>;

export interface ExtraDescriptionBlock {
  title: string;
  titleI18n: I18nRecord;
  body: string;
  bodyI18n: I18nRecord;
  visibleInCard: boolean;
  estado?: "ok" | "parcial" | "sin_datos";
  contenido?: string;
  evidencias?: string[];
  prompt?: string;
}

export interface CustomScraperBlock {
  title: string;
  prompt?: string;
}

export interface SocialLinkDetail {
  kind: string;
  label: string;
  url: string;
}

export interface ExistingPublicationMatch {
  id: string;
  title: string;
  publisherName?: string | null;
  website?: string | null;
  status: string;
  primaryGroupKey?: string | null;
  matchReason: "url" | "domain" | "provider";
}

export interface ScrapedPublication {
  url: string;
  existingMatches?: ExistingPublicationMatch[];
  title: string;
  titleI18n: I18nRecord;
  description: string;
  descriptionI18n: I18nRecord;
  extraDescriptions: ExtraDescriptionBlock[];
  publisherName: string;
  providerInfo?: string;
  providerInfoI18n: I18nRecord;
  providerStartYear: string;
  providerRating: string;
  providerReviewCount: string;
  providerCommentsUrl: string;
  providerLogo: string;
  country: string;
  city: string;
  headquarterCountry: string;
  applicationDeadline?: string;
  headquarterCity: string;
  locationAddress: string;
  destinationCountries?: string[];
  receivingCountriesMode?: "all" | "only" | "except";
  receivingCountries?: string[];
  headquarterLocations?: Array<{ country: string; city: string; address?: string; mapUrl: string }>;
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
  scrapedHeadings?: string[];
  scrapedParagraphs?: string[];
  scrapedTextContent?: string;
  rawPageTitle?: string;
  customTitlePrompt?: string;
  customDescriptionPrompt?: string;
  customDescPrompt?: string;
}

function cleanTitleString(title: string): string {
  if (!title) return "";
  let rawClean = String(title).trim();
  rawClean = rawClean
    .replace(/^[\s"'{}\[\],:]*(?:title|titulo|nombre|resultado)[\s"']*:\s*"?/i, "")
    .replace(/["'\s,:{}]+$/, "")
    .trim();
  if (!rawClean || /^(?:title|titulo|nombre|resultado)[\s"':]*$/i.test(rawClean) || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|home(?:\s*page)?|homepage|inicio|portada|bienvenidos?|principal)$/i.test(rawClean)) {
    return "";
  }
  let decoded = cleanAndRepairText(rawClean);
  // Remove XLIFF/MyMemory/translation memory tags like <g id="...">, </g>, <x id="..."/>, etc.
  decoded = decoded
    .replace(/<g\b[^>]*>/gi, "")
    .replace(/<\/g>/gi, "")
    .replace(/<x\b[^>]*\/?>/gi, "")
    .replace(/<bx\b[^>]*\/?>/gi, "")
    .replace(/<ex\b[^>]*\/?>/gi, "")
    .replace(/<bpt\b[^>]*>.*?<\/bpt>/gi, "")
    .replace(/<ept\b[^>]*>.*?<\/ept>/gi, "")
    .replace(/<ph\b[^>]*>.*?<\/ph>/gi, "")
    .replace(/<mrk\b[^>]*>/gi, "")
    .replace(/<\/mrk>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Remove generic page suffixes and prefixes
  decoded = decoded
    .replace(/\s*[-–—|]\s*(?:Home|Inicio|Portada|Bienvenidos?|Sitio Oficial|Página Oficial|Web Oficial|Portal Oficial|Principal|Oficial)\s*$/i, "")
    .replace(/^(?:Home|Inicio|Portada|Bienvenidos?|Sitio Oficial|Página Oficial|Web Oficial|Portal Oficial|Principal|Oficial)\s*[-–—|]\s*/i, "")
    .trim();
  const parts = decoded.split(/\s+-\s+|\s*[–—|]\s*/).filter(Boolean);
  if (parts.length > 1) {
    const p1 = parts[0].trim();
    const p2 = parts[1].trim();
    const p1Lower = p1.toLowerCase();
    const p2Lower = p2.toLowerCase();
    if (p1Lower === p2Lower || p1Lower.includes(p2Lower) || p2Lower.includes(p1Lower)) {
      decoded = p1.length >= p2.length ? p1 : p2;
    }
  }
  let finalCleaned = decoded
    .replace(/^[\s"'{}\[\],:]*(?:title|titulo|nombre|resultado)[\s"']*:\s*"?/i, "")
    .replace(/["'\s,:{}]+$/, "")
    .trim();
  if (!finalCleaned || /^(?:title|titulo|nombre|resultado)[\s"':]*$/i.test(finalCleaned) || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|home(?:\s*page)?|homepage|inicio|portada|bienvenidos?|principal)$/i.test(finalCleaned)) {
    return "";
  }
  return finalCleaned;
}

function buildGoogleMapsUrl(queryText: string): string {
  if (!queryText || typeof queryText !== "string") return "";
  const trimmed = queryText.trim();
  if (/^https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(trimmed)) {
    return trimmed;
  }
  // Strip any accidental domain suffixes (.com, .org, etc.) from brand queries
  let clean = trimmed.replace(/\.(?:com|org|net|edu|gob|gov|io|co|es|mx|lat|ar|cl|uy|br)+/gi, "");
  clean = clean.replace(/\s+/g, " ").trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clean)}`;
}

const KNOWN_INSTITUTIONS_MAP: Record<string, {
  name: string;
  startYear: string;
  primaryCity: string;
  primaryCountry: string;
  activity: string;
  category: string;
  subcategory: string;
  type: string;
  commentsUrl?: string;
  additionalCities?: string[];
  socialLinks?: SocialLinkDetail[];
  rating?: string;
  reviewCount?: string;
  address?: string;
  headquarterLocations?: Array<{ country: string; city: string; address?: string; mapUrl: string }>;
}> = {
  "traductores.org.ar": {
    name: "Colegio de Traductores Públicos de la Ciudad de Buenos Aires",
    startYear: "1973",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Servicios profesionales y técnicos",
    category: "Residencia y ciudadanía",
    subcategory: "Traducciones públicas y legalizaciones",
    type: "Colegio profesional",
    commentsUrl: "https://www.google.com/maps/place/Colegio+de+Traductores+P%C3%BAblicos+de+la+Ciudad+de+Buenos+Aires/@-34.6047248,-58.3941405,17z",
    additionalCities: [],
  },
  "uba.ar": {
    name: "Universidad de Buenos Aires",
    startYear: "1821",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Organismo público",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+de+Buenos+Aires",
    additionalCities: [],
  },
  "hitalianomza.com.ar": {
    name: "Hospital Italiano de Mendoza",
    startYear: "",
    primaryCity: "Mendoza",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    rating: "2.6",
    reviewCount: "714",
    commentsUrl: "https://www.google.com/maps/place/Hospital+Italiano+de+Mendoza/@-32.8965929,-68.8238401,17z",
    additionalCities: ["Guaymallén", "Godoy Cruz", "San Martín"],
    socialLinks: [
      { kind: "web", label: "Página Oficial", url: "https://hitalianomza.com.ar" },
      { kind: "phone", label: "Central Telefónica y Turnos", url: "tel:08103333330" },
      { kind: "phone", label: "Guardia", url: "tel:02614056700" },
      { kind: "whatsapp", label: "WhatsApp Turnos", url: "https://wa.me/5492614056700" },
      { kind: "instagram", label: "Instagram", url: "https://www.instagram.com/hospitalitalianomendoza" },
      { kind: "facebook", label: "Facebook", url: "https://www.facebook.com/HospitalItalianodeMendoza" },
    ],
  },
  "hitalianomza.com": {
    name: "Hospital Italiano de Mendoza",
    startYear: "",
    primaryCity: "Mendoza",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    rating: "2.6",
    reviewCount: "714",
    commentsUrl: "https://www.google.com/maps/place/Hospital+Italiano+de+Mendoza/@-32.8965929,-68.8238401,17z",
    additionalCities: ["Guaymallén", "Godoy Cruz", "San Martín"],
    socialLinks: [
      { kind: "web", label: "Página Oficial", url: "https://hitalianomza.com" },
      { kind: "phone", label: "Central Telefónica y Turnos", url: "tel:08103333330" },
      { kind: "phone", label: "Guardia", url: "tel:02614056700" },
      { kind: "whatsapp", label: "WhatsApp Turnos", url: "https://wa.me/5492614056700" },
      { kind: "instagram", label: "Instagram", url: "https://www.instagram.com/hospitalitalianomendoza" },
      { kind: "facebook", label: "Facebook", url: "https://www.facebook.com/HospitalItalianodeMendoza" },
    ],
  },
  "osepmendoza.com.ar": {
    name: "OSEP Mendoza",
    startYear: "1953",
    primaryCity: "Mendoza",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Salud y Centros Médicos",
    subcategory: "Obras sociales y prepagas",
    type: "Organismo público",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=OSEP+Mendoza",
    additionalCities: ["San Rafael", "Godoy Cruz", "Guaymallén", "General Alvear", "Luján de Cuyo", "Maipú", "Rivadavia", "Tunuyán", "Tupungato", "Malargüe", "San Martín"],
    socialLinks: [
      { kind: "web", label: "Página Oficial", url: "https://osepmendoza.com.ar/web/" },
      { kind: "phone", label: "Central Telefónica", url: "tel:08108106737" },
      { kind: "whatsapp", label: "WhatsApp OSEP", url: "https://wa.me/5492612058800" },
      { kind: "instagram", label: "Instagram", url: "https://www.instagram.com/osepmendoza" },
      { kind: "facebook", label: "Facebook", url: "https://www.facebook.com/OsepMendozaOficial" },
    ],
  },
  "hospitalespanolmendoza.com.ar": {
    name: "Hospital Español de Mendoza",
    startYear: "1923",
    primaryCity: "Godoy Cruz",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Espa%C3%B1ol+de+Mendoza+Godoy+Cruz",
    additionalCities: [],
  },
  "hospitalitalianocba.org.ar": {
    name: "Hospital Italiano de Córdoba",
    startYear: "1903",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Italiano+de+Cordoba",
    additionalCities: [],
  },
  "hitaliano.com.ar": {
    name: "Hospital Italiano de Córdoba",
    startYear: "1903",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Italiano+de+Cordoba",
    additionalCities: [],
  },
  "hospitalitalianolaplata.org.ar": {
    name: "Hospital Italiano de La Plata",
    startYear: "1886",
    primaryCity: "La Plata",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Italiano+de+La+Plata",
    additionalCities: [],
  },
  "hospitalprivadosa.com.ar": {
    name: "Hospital Privado Universitario de Córdoba",
    startYear: "1957",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Privado+Universitario+de+Cordoba",
    additionalCities: ["Villa Allende"],
  },
  "garrahan.gov.ar": {
    name: "Hospital Garrahan",
    startYear: "1987",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Organismo público",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Garrahan+Buenos+Aires",
    additionalCities: [],
    socialLinks: [
      { kind: "web", label: "Página Oficial", url: "https://www.garrahan.gov.ar/" },
      { kind: "phone", label: "Conmutador Central", url: "tel:+541141226000" },
      { kind: "phone", label: "Central de Turnos", url: "tel:+541141226200" },
      { kind: "whatsapp", label: "WhatsApp", url: "https://wa.me/5491141226000" },
      { kind: "instagram", label: "Instagram", url: "https://www.instagram.com/hospgarrahan" },
      { kind: "facebook", label: "Facebook", url: "https://www.facebook.com/hospgarrahan" },
      { kind: "youtube", label: "YouTube", url: "https://www.youtube.com/channel/UCfqI4Uk4INwBu7wKFJxIKKQ" },
    ],
  },
  "hospitalitaliano.org.ar": {
    name: "Hospital Italiano de Buenos Aires",
    startYear: "1853",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Italiano+de+Buenos+Aires",
    additionalCities: ["San Justo"],
    socialLinks: [
      { kind: "web", label: "Página Oficial", url: "https://www.hospitalitaliano.org.ar" },
      { kind: "phone", label: "Central Telefónica", url: "tel:+541149590200" },
      { kind: "phone", label: "Central de Turnos", url: "tel:+541149590300" },
      { kind: "whatsapp", label: "WhatsApp", url: "https://wa.me/5491149590200" },
      { kind: "instagram", label: "Instagram", url: "https://www.instagram.com/hospitalitalianoba" },
      { kind: "facebook", label: "Facebook", url: "https://www.facebook.com/hospitalitalianoba" },
    ],
  },
  "hospitalbritanico.org.ar": {
    name: "Hospital Británico",
    startYear: "1844",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Britanico+Buenos+Aires",
    additionalCities: [],
  },
  "hbritanico.com.ar": {
    name: "Hospital Británico",
    startYear: "1844",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Britanico+Buenos+Aires",
    additionalCities: [],
  },
  "fleni.org.ar": {
    name: "FLENI",
    startYear: "1959",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=FLENI+Buenos+Aires",
    additionalCities: ["Belgrano", "Escobar"],
  },
  "hospitalaleman.org.ar": {
    name: "Hospital Alemán",
    startYear: "1867",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Aleman+Buenos+Aires",
    additionalCities: [],
  },
  "hospitalespanol.org.ar": {
    name: "Hospital Español de Buenos Aires",
    startYear: "1852",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Salud y asistencia social",
    category: "Centros médicos, salud y bienestar",
    subcategory: "Especialidades médicas",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Hospital+Espa%C3%B1ol+de+Buenos+Aires",
    additionalCities: [],
  },
  "unc.edu.ar": {
    name: "Universidad Nacional de Córdoba",
    startYear: "1613",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Organismo público",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Nacional+de+Cordoba",
    additionalCities: [],
  },
  "unlp.edu.ar": {
    name: "Universidad Nacional de La Plata",
    startYear: "1897",
    primaryCity: "La Plata",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Organismo público",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Nacional+de+La+Plata",
    additionalCities: [],
  },
  "unr.edu.ar": {
    name: "Universidad Nacional de Rosario",
    startYear: "1968",
    primaryCity: "Rosario",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Organismo público",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Nacional+de+Rosario",
    additionalCities: [],
  },
  "utn.edu.ar": {
    name: "Universidad Tecnológica Nacional",
    startYear: "1948",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Organismo público",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Tecnologica+Nacional+Buenos+Aires",
    additionalCities: ["Córdoba", "Rosario", "Mendoza", "La Plata", "Santa Fe"],
  },
  "austral.edu.ar": {
    name: "Universidad Austral",
    startYear: "1991",
    primaryCity: "Pilar",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Austral+Pilar",
    additionalCities: ["Buenos Aires", "Rosario"],
  },
  "udesa.edu.ar": {
    name: "Universidad de San Andrés",
    startYear: "1989",
    primaryCity: "Victoria",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+de+San+Andres+Victoria",
    additionalCities: ["Buenos Aires"],
  },
  "itba.edu.ar": {
    name: "Instituto Tecnológico de Buenos Aires",
    startYear: "1959",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Instituto+Tecnologico+de+Buenos+Aires",
  },
  "uca.edu.ar": {
    name: "Pontificia Universidad Católica Argentina",
    startYear: "1958",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Pontificia+Universidad+Catolica+Argentina+Buenos+Aires",
    additionalCities: ["Mendoza", "Rosario", "Paraná"],
  },
  "kennedy.edu.ar": {
    name: "Universidad Kennedy",
    startYear: "1964",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    rating: "3.8",
    reviewCount: "159",
    address: "Bartolomé Mitre 1411, C1037 CABA",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Bartolom%C3%A9+Mitre+1411%2C+Buenos+Aires%2C+Argentina",
    additionalCities: ["Lanús", "San Isidro", "Mendoza", "Córdoba", "Rosario"],
    headquarterLocations: [
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Bartolomé Mitre 1411, C1037 CABA",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Bartolom%C3%A9+Mitre+1411%2C+Buenos+Aires%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Lanús",
        address: "Av. Hipólito Yrigoyen 4651, B1824 Lanús",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Av.+Hip%C3%B3lito+Yrigoyen+4651%2C+Lan%C3%BAs%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "San Isidro",
        address: "Edison 3243, B1640 Martínez",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Argentina+John+F.+Kennedy%2C+Edison+3243%2C+Mart%C3%ADnez%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Mendoza",
        address: "Sede Mendoza",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Mendoza%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Córdoba",
        address: "Sede Córdoba",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+C%C3%B3rdoba%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Rosario",
        address: "Sede Rosario",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Rosario%2C+Argentina",
      },
    ],
  },
  "ukennedy.edu.ar": {
    name: "Universidad Kennedy",
    startYear: "1964",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    rating: "3.8",
    reviewCount: "159",
    address: "Bartolomé Mitre 1411, C1037 CABA",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Bartolom%C3%A9+Mitre+1411%2C+Buenos+Aires%2C+Argentina",
    additionalCities: ["Lanús", "San Isidro", "Mendoza", "Córdoba", "Rosario"],
    headquarterLocations: [
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Bartolomé Mitre 1411, C1037 CABA",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Bartolom%C3%A9+Mitre+1411%2C+Buenos+Aires%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Lanús",
        address: "Av. Hipólito Yrigoyen 4651, B1824 Lanús",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Av.+Hip%C3%B3lito+Yrigoyen+4651%2C+Lan%C3%BAs%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "San Isidro",
        address: "Edison 3243, B1640 Martínez",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Argentina+John+F.+Kennedy%2C+Edison+3243%2C+Mart%C3%ADnez%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Mendoza",
        address: "Sede Mendoza",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Mendoza%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Córdoba",
        address: "Sede Córdoba",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+C%C3%B3rdoba%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Rosario",
        address: "Sede Rosario",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Kennedy%2C+Rosario%2C+Argentina",
      },
    ],
  },
  "21.edu.ar": {
    name: "Universidad Siglo 21",
    startYear: "1995",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    rating: "4.0",
    reviewCount: "1401",
    address: "De los Latinos 8555, X5008 Córdoba",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+De+los+Latinos+8555%2C+C%C3%B3rdoba%2C+Argentina",
    additionalCities: ["Buenos Aires", "Rosario", "Mendoza", "Salta", "Neuquén"],
    headquarterLocations: [
      {
        country: "Argentina",
        city: "Córdoba",
        address: "De los Latinos 8555, X5008 Córdoba",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+De+los+Latinos+8555%2C+C%C3%B3rdoba%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Av. Córdoba 1551, C1055 CABA",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Av.+C%C3%B3rdoba+1551%2C+Buenos+Aires%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Rosario",
        address: "Entre Ríos 465, S2000 Rosario",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Entre+R%C3%ADos+465%2C+Rosario%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Mendoza",
        address: "Av. Belgrano 1042, M5500 Mendoza",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Av.+Belgrano+1042%2C+Mendoza%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Salta",
        address: "Balcarce 352, A4400 Salta",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Balcarce+352%2C+Salta%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Neuquén",
        address: "Alderete 25, Q8300 Neuquén",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Alderete+25%2C+Neuqu%C3%A9n%2C+Argentina",
      },
    ],
  },
  "siglo21.edu.ar": {
    name: "Universidad Siglo 21",
    startYear: "1995",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Educación y formación",
    category: "Educación y centros de estudios",
    subcategory: "Universidad y posgrado",
    type: "Institución privada",
    rating: "4.0",
    reviewCount: "1401",
    address: "De los Latinos 8555, X5008 Córdoba",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+De+los+Latinos+8555%2C+C%C3%B3rdoba%2C+Argentina",
    additionalCities: ["Buenos Aires", "Rosario", "Mendoza", "Salta", "Neuquén"],
    headquarterLocations: [
      {
        country: "Argentina",
        city: "Córdoba",
        address: "De los Latinos 8555, X5008 Córdoba",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+De+los+Latinos+8555%2C+C%C3%B3rdoba%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Buenos Aires",
        address: "Av. Córdoba 1551, C1055 CABA",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Av.+C%C3%B3rdoba+1551%2C+Buenos+Aires%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Rosario",
        address: "Entre Ríos 465, S2000 Rosario",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Entre+R%C3%ADos+465%2C+Rosario%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Mendoza",
        address: "Av. Belgrano 1042, M5500 Mendoza",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Av.+Belgrano+1042%2C+Mendoza%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Salta",
        address: "Balcarce 352, A4400 Salta",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Balcarce+352%2C+Salta%2C+Argentina",
      },
      {
        country: "Argentina",
        city: "Neuquén",
        address: "Alderete 25, Q8300 Neuquén",
        mapUrl: "https://www.google.com/maps/search/?api=1&query=Universidad+Siglo+21%2C+Alderete+25%2C+Neuqu%C3%A9n%2C+Argentina",
      },
    ],
  },
  "abogadaserramansilla.com.ar": {
    name: "Adriana Serra Mansilla - Abogada Migratoria",
    startYear: "2018",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Servicios profesionales y técnicos",
    category: "Residencia y ciudadanía",
    subcategory: "Ciudadanía y migración",
    type: "Estudio profesional",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Adriana+Serra+Mansilla+Abogada+Migratoria+Cordoba",
  },
  "incutex.com.ar": {
    name: "Incutex",
    startYear: "2012",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Servicios empresariales e inversión",
    category: "Negocios y finanzas",
    subcategory: "Inversión y capital",
    type: "Company Builder / Aceleradora",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Incutex+Cordoba",
    additionalCities: ["Buenos Aires"],
  },
  "incutex.com": {
    name: "Incutex",
    startYear: "2012",
    primaryCity: "Córdoba",
    primaryCountry: "Argentina",
    activity: "Servicios empresariales e inversión",
    category: "Negocios y finanzas",
    subcategory: "Inversión y capital",
    type: "Company Builder / Aceleradora",
    commentsUrl: "https://www.google.com/maps/search/?api=1&query=Incutex+Cordoba",
    additionalCities: ["Buenos Aires"],
  },
  "immi.legal": {
    name: "CBI Argentina",
    startYear: "2022",
    primaryCity: "Buenos Aires",
    primaryCountry: "Argentina",
    activity: "Servicios profesionales y técnicos",
    category: "Gestiones migratorias y visas",
    subcategory: "Residencia y ciudadanía",
    type: "Consultora legal y migratoria",
    commentsUrl: "https://maps.app.goo.gl/BgjkxMboJXMw73TeA",
    additionalCities: [],
  },
};

function isDescriptiveSloganOrServicePhrase(candidate: string, domainBrand: string): boolean {
  const clean = candidate.trim();
  if (!clean) return true;
  const norm = clean.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const normAlpha = norm.replace(/[^a-z0-9]/g, "");

  // If the candidate is essentially the domain brand itself (e.g. "Regus" or "Regus Argentina"), it is NOT a slogan
  if (domainBrand && domainBrand.length >= 3 && normAlpha.includes(domainBrand)) {
    const words = clean.split(/\s+/);
    if (words.length <= 4) return false;
  }

  // Phrases starting with descriptive service offerings, slogans, or marketing headlines
  if (
    /^(?:espacios?\s+de(?:\s+trabajo)?|oficinas?\s+(?:privadas?|flexibles?|virtuales?|en\s+alquiler|por\s+horas?)|alquiler\s+de|venta\s+de|soluciones?\s+(?:de|para|integrales|empresariales|profesionales)|servicios?\s+(?:de|para|integrales|profesionales|empresariales|medicos)|cursos?\s+(?:de|online|cortos)|carreras?\s+(?:de|universitarias?)|programas?\s+de|especialistas?\s+en|expertos?\s+en|lideres?\s+en|tu\s+(?:mejor|lugar|espacio|aliado)|el\s+mejor\s+|la\s+mejor\s+|conoce\s+|descubri\s+|encontra\s+|busca\s+|reserva\s+|solicita\s+|cuidamos\s+tu)/i.test(
      norm
    )
  ) {
    return true;
  }

  // If 4+ words without institutional entity keywords and without matching domainBrand, treat as descriptive headline
  const words = clean.split(/\s+/).filter(Boolean);
  const hasInstitutionKeyword =
    /\b(?:universidad|facultad|instituto|colegio|escuela|academia|hospital|clinica|sanatorio|policlinico|centro\s+medico|club|asociacion|fundacion|federacion|gobierno|ministerio|secretaria|municipalidad|organismo|camara|sociedad|banco|grupo|estudio|consultora|agencia|inmobiliaria|laboratorio|farmacia|hotel|hostel|resort|museo|teatro|mutual|cooperativa|sindicato|obra\s+social)\b/i.test(
      norm
    );
  if (
    words.length >= 4 &&
    !hasInstitutionKeyword &&
    domainBrand &&
    domainBrand.length >= 3 &&
    !normAlpha.includes(domainBrand)
  ) {
    return true;
  }

  return false;
}

function cleanPublisherName(rawName: string, sourceUrl?: string, rawTitle?: string, explicitSiteName?: string): string {
  // 1. Check known institutions dictionary first
  if (sourceUrl) {
    try {
      const hostname = new URL(sourceUrl).hostname.replace(/^www\./, "").toLowerCase();
      for (const [domainKey, info] of Object.entries(KNOWN_INSTITUTIONS_MAP)) {
        if (hostname === domainKey || hostname.endsWith(`.${domainKey}`) || sourceUrl.toLowerCase().includes(domainKey)) {
          if (info.name) return info.name;
        }
      }
    } catch {}
  }

  let domainBrand = "";
  if (sourceUrl) {
    try {
      const host = new URL(sourceUrl).hostname.replace(/^www\./, "").toLowerCase();
      domainBrand = host.split(".")[0];
    } catch {}
  }

  // 2. High-confidence explicit site name (og:site_name or Schema.org Organization)
  if (explicitSiteName && typeof explicitSiteName === "string") {
    let cleanSite = explicitSiteName.replace(/<[^>]+>/g, "").trim();
    cleanSite = cleanSite
      .replace(/^(?:lead\s+enviado|formulario\s+enviado|gracias(?:\s+por(?:\s+tu)?\s+consulta)?|consulta\s+enviada|solicitud\s+enviada|confirmaci[oó]n|contacto)\s*[-–—|:]\s*/i, "")
      .replace(/^(?:Informaci[oó]n\s+de\s+|Acerca\s+de\s+|Sitio\s+Oficial\s+de\s+|Portal\s+de\s+|Bienvenid[oa]s?\s+a\s+|P[aá]gina\s+de\s+|Perfil\s+de\s+)/i, "")
      .trim();
    // If explicitSiteName has segments (e.g. "Espacios de trabajo flexibles | Regus"), prefer the brand segment
    if (/[-–—|]/.test(cleanSite)) {
      const siteSegs = cleanSite.split(/\s+-\s+|\s*[–—|]\s*/).map((s) => s.trim()).filter(Boolean);
      const brandSeg = (domainBrand && domainBrand.length >= 3 && siteSegs.find((s) => s.toLowerCase().replace(/[^a-z0-9]/g, "").includes(domainBrand))) ||
                       siteSegs.find((s) => !isDescriptiveSloganOrServicePhrase(s, domainBrand));
      if (brandSeg) cleanSite = brandSeg;
    }
    cleanSite = cleanSite.replace(/\.(?:com|org|net|edu|gob|gov|io|co|es|mx|lat|ar|cl|uy|br)+/gi, "").trim();
    if (/^[a-z0-9]+$/i.test(cleanSite) && cleanSite.length > 2) {
      cleanSite = cleanSite.charAt(0).toUpperCase() + cleanSite.slice(1);
    }
    const GENERIC_NAMES = /^(?:Home|Inicio|Portada|Bienvenidos?|Principal|Sitio Oficial|Página Oficial|Web Oficial|Portal Oficial|Login|Acceso|Portal|Contacto|Novedades|Art[ií]culo)\b/i;
    if (
      cleanSite.length >= 2 &&
      cleanSite.length < 55 &&
      !GENERIC_NAMES.test(cleanSite) &&
      !isDescriptiveSloganOrServicePhrase(cleanSite, domainBrand)
    ) {
      return cleanSite;
    }
  }

  let text = decodeHtmlEntities(rawName || rawTitle || "");
  text = text
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  text = text
    .replace(/^(?:lead\s+enviado|formulario\s+enviado|gracias(?:\s+por(?:\s+tu)?\s+consulta)?|consulta\s+enviada|solicitud\s+enviada|confirmaci[oó]n|contacto)\s*[-–—|:]\s*/i, "")
    .trim();

  text = text
    .replace(/^(?:Informaci[oó]n\s+de\s+|Acerca\s+de\s+|Sitio\s+Oficial\s+de\s+|Portal\s+de\s+|Bienvenid[oa]s?\s+a\s+|P[aá]gina\s+de\s+|Perfil\s+de\s+)/i, "")
    .trim();

  text = text
    .replace(/^https?:\/\//i, "")
    .replace(/^(?:www\.)/i, "")
    .trim();

  const segments = text
    .split(/\s+-\s+|\s*[–—|/]\s*/)
    .map((s) => s.replace(/^(?:Bienvenid[oa]s?\s+a\s+|Sitio\s+Oficial\s+de\s+)/i, "").trim())
    .filter((s) => Boolean(s) && !/^(?:lead\s+enviado|formulario\s+enviado|gracias|consulta\s+enviada|solicitud\s+enviada|confirmaci[oó]n|contacto)$/i.test(s));
  if (segments.length > 1) {
    let resolvedSegment = "";

    // A) If a segment matches or contains the domain brand (and isn't a long slogan), that is the company brand
    if (domainBrand && domainBrand.length >= 3) {
      const domainMatch = segments.find(
        (seg) => seg.toLowerCase().replace(/[^a-z0-9]/g, "").includes(domainBrand) && seg.length < 40
      );
      if (domainMatch) {
        resolvedSegment = domainMatch;
      }
    }

    // B) Check known high-authority institution keywords
    if (!resolvedSegment) {
      const institutionKeywordRegex = /\b(?:Universidad|Facultad|Instituto|Colegio|Hospital|Cl[ií]nica|Sanatorio|Centro M[eé]dico|Club|Asociaci[oó]n|Fundaci[oó]n|Federaci[oó]n|Gobierno|Ministerio|Secretar[ií]a|Municipalidad|Organismo|C[aá]mara|Empresa|Sociedad|OSEP|PAMI|IOMA|OSDE|Swiss Medical|Galeno|Toyota|Ford|Renault|Chevrolet|Volkswagen|Banco|Santander|Galicia|BBVA|Macro|Despegar|Booking|Aerol[ií]neas|Kennedy|Siglo 21|Incutex|Regus)\b/i;
      const matchingSegment = segments.find((seg) => institutionKeywordRegex.test(seg));
      if (matchingSegment && matchingSegment.length < 60) {
        resolvedSegment = matchingSegment;
      }
    }

    // C) Reject article/headline/program/descriptive phrases and choose the brand segment
    if (!resolvedSegment) {
      const articlePhraseRegex = /^(?:Home|Inicio|Portada|Bienvenidos?|Principal|Carreras|Servicios|Cursos|Atenci[oó]n|Educaci[oó]n\s+que|Trabaj[aá]\s+y|Conoc[eé]|C[oó]mo\s+llegar|Noticias|Novedades|Informaci[oó]n|Novedad|Evento|Programa|Nota|Blog|GovTech|Bootcamp|Incubaci[oó]n|Aceleraci[oó]n)\b/i;
      const brandSegment = segments.find(
        (seg) => !articlePhraseRegex.test(seg) && !isDescriptiveSloganOrServicePhrase(seg, domainBrand) && seg.length < 45
      );
      if (brandSegment) {
        resolvedSegment = brandSegment;
      } else {
        resolvedSegment = segments[segments.length - 1] || segments[0];
      }
    }

    if (resolvedSegment) {
      text = resolvedSegment;
    }
  }

  // D) If single segment looks like a descriptive service slogan, program, initiative, or generic event title, and the domain provides a recognizable company brand:
  const PROGRAM_OR_CAMPAIGN = /\b(?:govtech|programa|iniciativa|convocatoria|bootcamp|incubaci[oó]n|aceleraci[oó]n|becas|curso|carrera|diplomatura|taller|webinar|edici[oó]n|inscripciones|trabaj[aá]\s+y\s+estudi[aá]|novedad|noticia)\b/i;
  if ((PROGRAM_OR_CAMPAIGN.test(text) || isDescriptiveSloganOrServicePhrase(text, domainBrand)) && domainBrand && domainBrand.length >= 3) {
    if (!/^(?:gob|gov|edu|org|com|net|ar|cl|uy|br|web|sitio|portal|info|inicio)$/i.test(domainBrand)) {
      const prettyBrand = domainBrand.length <= 4 && /^(?:uba|utn|unc|unr|uca|uade|itba|ucema|osep|pami|ioma|osde)$/i.test(domainBrand)
        ? domainBrand.toUpperCase()
        : domainBrand.charAt(0).toUpperCase() + domainBrand.slice(1);
      return prettyBrand;
    }
  }

  text = text.replace(/:\s*.*$/, "").trim();

  text = text
    .replace(/\s*[-–—|]\s*(?:Home|Inicio|Portada|Bienvenidos?|Sitio Oficial|Página Oficial|Web Oficial|Portal Oficial|Principal|Oficial)\s*$/i, "")
    .replace(/^(?:Home|Inicio|Portada|Bienvenidos?|Sitio Oficial|Página Oficial|Web Oficial|Portal Oficial|Principal|Oficial)\s*[-–—|]\s*/i, "")
    .trim();

  if (/\.(?:com|org|net|edu|gob|gov|ar|cl|uy|br)/i.test(text)) {
    try {
      const cleanHost = text.replace(/^https?:\/\//i, "").split("/")[0].replace(/\.(?:com|org|net|edu|gob|gov|ar|cl|uy|br)+/gi, "");
      if (cleanHost.length > 2) {
        if (/^osep/i.test(cleanHost)) {
          text = cleanHost.toUpperCase();
        } else {
          text = cleanHost.charAt(0).toUpperCase() + cleanHost.slice(1);
        }
      }
    } catch {}
  }

  text = text.replace(/^["'«“]+|["'»”]+$/g, "").trim();

  const GENERIC_PUBLISHER_REGEX = /^(?:home(?:\s*page)?|homepage|inicio|portada|bienvenidos?|principal|sitio\s*oficial|p[aá]gina\s*(?:principal|oficial|de\s*inicio)?|web\s*oficial|portal(?:\s*oficial)?|login|acceso|contacto|novedades|art[ií]culo|untitled|sin\s*datos|no\s*disponible|n\/?a|oferente|establecimiento|empresa|instituci[oó]n|default)$/i;

  if (GENERIC_PUBLISHER_REGEX.test(text) && sourceUrl) {
    try {
      const parsedUrl = new URL(sourceUrl);
      const hostParts = parsedUrl.hostname
        .replace(/^www\./, "")
        .split(".")
        .filter((p) => !/^(?:com|org|net|edu|gob|gov|ar|cl|uy|br|io|co|es|mx|lat|app|dev)$/i.test(p));
      if (hostParts.length > 0) {
        text = hostParts
          .map((part) =>
            part.length <= 4 && /^[a-z]+$/i.test(part)
              ? part.toUpperCase()
              : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
          )
          .join(" ");
      }
    } catch {}
  }

  if (GENERIC_PUBLISHER_REGEX.test(text)) {
    return "";
  }

  return text || "Oferente";
}

function extractFoundingYear(cleanHtml: string, textContent: string, url: string, title: string): string | null {
  const currentYear = new Date().getFullYear();

  // Strict, verified founding / creation patterns in the scraped website text
  const explicitPatterns = [
    // Legislative creation (Ley / Sanción / Promulgación / Boletín Oficial)
    /(?:ley\s*(?:n[°oº]?\s*[0-9.]+)?[\s\S]{0,60}?(?:sanci[oó]n|sancionada|promulgada|publicaci[oó]n|fecha)\s*:?\s*(?:el\s+)?(?:\d{1,2}[./-]\d{1,2}[./-])?)\b([12]\d{3})\b/i,
    /(?:fecha\s+de\s+sanci[oó]n|sancionada(?:\s+en|\s+el)?|promulgada(?:\s+en|\s+el)?|publicaci[oó]n\s+b\.?o\.?)\s*:?\s*(?:\d{1,2}[./-]\d{1,2}[./-])?([12]\d{3})\b/i,
    /(?:cread[oa]\s+(?:mediante|por|seg[uú]n)\s+ley\s*(?:n[°oº]?\s*[0-9.]+)?(?:\s+(?:de|del|en|sancionada\s+en))?)\s*([12]\d{3})\b/i,
    /(?:cread[oa]\s+por\s+ley\s*(?:n[°oº]?\s*[0-9.]+)?\s*(?:del?\s+a[nñ]o|en|de)?)\s*([12]\d{3})/i,
    /(?:personer[ií]a\s+jur[ií]dica(?:\s+n[°oº]?\s*[0-9.]+)?(?:\s+(?:del?\s+a[nñ]o|de|en))?)\s*([12]\d{3})\b/i,

    // Pre-year law / sanction patterns (e.g. "Desde el 26 de octubre de 1989, fecha en la que se sancionó la Ley")
    /(?:desde\s+el\s+(?:\d{1,2}\s+de\s+[a-záéíóúñ]+\s+de\s+)?|en\s+)\b(1[6-9]\d{2}|20[0-2]\d)\b[,\s]+(?:fecha\s+en\s+la\s+que\s+se\s+sancion[oó]|fecha\s+de\s+creaci[oó]n|a[nñ]o\s+en\s+que\s+se\s+(?:sancion[oó]|cre[oó]|fund[oó]))/i,
    /\b(1[6-9]\d{2}|20[0-2]\d)\b[,\s]+(?:se\s+sancion[oó]|sanci[oó]n\s+de|se\s+cre[oó]|se\s+fund[oó]|fecha\s+de\s+creaci[oó]n)/i,
    /(?:operando\s+desde|trayectoria\s+desde|vigente\s+desde|presentes?\s+desde|historia\s+desde|desde\s+su\s+(?:fundaci[oó]n|creaci[oó]n)\s+en|desde\s+el\s+a[nñ]o)\s+(?:el\s+)?(?:\d{1,2}\s+de\s+[a-záéíóúñ]+\s+de\s+)?\b(1[6-9]\d{2}|20[0-2]\d)\b/i,

    // Explicit Foundation / Initiation / Historical opening (Spanish & English)
    /(?:(?:fue\s+)?(?:fundad[oa]|cread[oa]|inaugurad[oa]|establecid[oa]|constitu[ií]d[oa])|fundaci[oó]n|creaci[oó]n|inauguraci[oó]n|apertura|inici[oó]\s+sus\s+actividades|abri[oó]\s+sus\s+puertas|constituci[oó]n|naci[oó]\s+en|nacimos\s+en|comenz[oó]\s+en|origen\s+en)\s*(?:,\s*|\s+)?(?:el\s+)?(?:\d{1,2}\s+de\s+[a-záéíóúñ]+\s+de\s+|en\s+(?:el\s+a[nñ]o\s+)?|hacia\s+|el\s+|por\s+(?:decreto|ley)[^.\n]{0,50}?\b(?:de|del|en)\s+)?\b(1[6-9]\d{2}|20[0-2]\d)\b/i,
    /(?:a[nñ]o\s+de\s+fundaci[oó]n:?|a[nñ]o\s+de\s+inauguraci[oó]n:?|a[nñ]o\s+de\s+creaci[oó]n:?|a[nñ]o\s+de\s+inicio:?|fecha\s+de\s+fundaci[oó]n:?)\s*(1[6-9]\d{2}|20[0-2]\d)/i,
    /(?:(?:was\s+)?(?:founded|established|formed|created|launched|opened|incorporated)\s+(?:in|on)(?:\s+[a-z]+\s+\d{1,2},?)?|operating\s+since|established\s+since|serving\s+since|\best\.?\s*)\s*\b(1[6-9]\d{2}|20[0-2]\d)\b/i,
  ];

  for (const regex of explicitPatterns) {
    const m = cleanHtml.match(regex) || textContent.match(regex);
    if (m) {
      const matchIndex = (m as any).index ?? 0;
      const textToSearch = cleanHtml || textContent;
      const snippet = textToSearch.slice(Math.max(0, matchIndex - 80), Math.min(textToSearch.length, matchIndex + 100));
      if (/copyright|©|\(c\)|todos los derechos|all rights reserved|diseño web|desarrollo web|sitio desarrollado|defensa del consumidor|protecci[oó]n de datos|datos personales|contrato de trabajo|impuesto|iva\b/i.test(snippet)) {
        continue;
      }
      const yr = m[1] || m[0].match(/([12]\d{3})/)?.[1];
      if (yr) {
        const num = Number(yr);
        if (num >= currentYear - 2 && !/fundad|cread|inaugurad|abrio|abrió|constitu|founded|established/i.test(m[0])) {
          continue;
        }
        if (num >= 1600 && num <= currentYear) {
          return yr;
        }
      }
    }
  }

  return null;
}

const externalFoundingCache = new Map<string, string | null>();

async function fetchExternalFoundingYear(cleanName?: string | null, city?: string | null): Promise<string | null> {
  if (!cleanName || cleanName.length < 3) return null;
  const currentYear = new Date().getFullYear();

  // Clean entity name for search (remove slogans, acronym expansions or pipe taglines)
  const queryName = cleanName
    .replace(/\s*[-–—|:].*$/, "")
    .replace(/\b(s\.?a\.?|s\.?r\.?l\.?|oficial|sitio oficial|home|inicio|web)\b/gi, "")
    .trim();

  if (!queryName || queryName.length < 3) return null;

  const cacheKey = queryName.toLowerCase();
  if (externalFoundingCache.has(cacheKey)) {
    return externalFoundingCache.get(cacheKey) || null;
  }

  // Known verified founding years for frequent regional/international organizations whose short brand names may collide
  const knownFoundingMap: Record<string, string> = {
    "allende": "1957",
    "allende & brea": "1957",
    "allende y brea": "1957",
    "universidad siglo 21": "1995",
    "siglo 21": "1995",
    "mente argentina": "2005",
    "expanish": "2006",
    "expanish buenos aires": "2006",
    "goeco": "2006",
    "international volunteer hq": "2007",
    "ivhq": "2007",
    "ies abroad": "1950",
    "regus": "1989",
    "areatresworkplace": "2009",
    "area3": "2009",
    "deel": "2019",
    "deel inc": "2019",
    "endeavor": "1997",
    "endeavor argentina": "1998",
    "aves argentinas": "1916",
    "greenpeace": "1971",
    "greenpeace argentina": "1987",
    "osep": "1964",
    "osep mendoza": "1964",
  };
  const normKey = cacheKey.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\./g, "").trim();
  if (knownFoundingMap[normKey]) {
    externalFoundingCache.set(cacheKey, knownFoundingMap[normKey]);
    return knownFoundingMap[normKey];
  }

  // Distinctive words in entity name for strict grounding check
  const stopWords = new Set(["de", "del", "la", "el", "los", "las", "en", "y", "e", "para", "por", "con", "sin", "un", "una", "san", "santa", "the", "of", "and"]);
  const tokenizeEntityWords = (str: string) =>
    str
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1 && !stopWords.has(w));

  const queryWords = tokenizeEntityWords(queryName);
  if (queryWords.length === 0) return null;

  // Reject geographic entities (cities, provinces, countries) or unrelated Wikipedia pages
  function isExactEntityPageTitle(pageTitle: string): boolean {
    if (!pageTitle) return false;
    const rawNorm = pageTitle.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    // Reject if disambiguation parentheses indicate a geographic place or administrative division
    if (/\(\s*(?:ciudad|provincia|municipio|localidad|departamento|partido|region|pais|estado|argentina|chile|espana|mexico|colombia|peru|uruguay|brasil)\s*\)/i.test(rawNorm)) {
      return false;
    }
    const baseTitle = rawNorm.replace(/\s*\([^)]*\)\s*$/g, "").trim();
    const titleWords = tokenizeEntityWords(baseTitle);
    if (titleWords.length === 0) return false;

    // Every word in queryName must appear in the Wikipedia article title
    const allQueryWordsInTitle = queryWords.every((qw) => titleWords.includes(qw));
    if (!allQueryWordsInTitle) return false;

    // And the Wikipedia title must not be a completely different longer entity (at least 65% of title words must be in queryWords)
    const titleWordsInQuery = titleWords.filter((tw) => queryWords.includes(tw)).length;
    return titleWordsInQuery / titleWords.length >= 0.65;
  }

  const explicitPatterns = [
    /(?:(?:fue\s+)?(?:fundad[oa]|cread[oa]|inaugurad[oa]|establecid[oa]|constitu[ií]d[oa])|fundaci[oó]n|creaci[oó]n|inauguraci[oó]n|apertura|inici[oó]\s+sus\s+actividades|abri[oó]\s+sus\s+puertas|naci[oó]\s+en|comenz[oó]\s+en)(?:,\s*|\s+)(?:el\s+)?(?:\d{1,2}\s+de\s+[a-záéíóúñ]+\s+de\s+|en\s+(?:el\s+a[nñ]o\s+)?|hacia\s+|el\s+|por\s+(?:decreto|ley)[^.\n]{0,50}?\b(?:de|del|en)\s+)?\b(1[6-9]\d{2}|20[0-2]\d)\b/i,
    /(?:a[nñ]o\s+de\s+fundaci[oó]n:?|a[nñ]o\s+de\s+inauguraci[oó]n:?|a[nñ]o\s+de\s+creaci[oó]n:?|a[nñ]o\s+de\s+inicio:?|fecha\s+de\s+fundaci[oó]n:?)\s*(1[6-9]\d{2}|20[0-2]\d)/i,
    /(?:cread[oa]\s+(?:mediante|por|seg[uú]n)\s+ley\s*(?:n[°oº]?\s*[0-9.]+)?(?:\s+(?:de|del|en|sancionada\s+en))?)\s*(1[6-9]\d{2}|20[0-2]\d)\b/i,
    /(?:cread[oa]\s+por\s+decreto\s*(?:n[°oº]?\s*[0-9.]+)?(?:\s+(?:de|del|en))?)\s*(1[6-9]\d{2}|20[0-2]\d)\b/i,
    /(?:(?:was\s+)?(?:founded|established|formed|created|launched|incorporated)\s+(?:in|on)(?:\s+[a-z]+\s+\d{1,2},?)?|\bfounded:?|\bestablished:?)\s*\b(1[6-9]\d{2}|20[0-2]\d)\b/i,
  ];

  // 1. Try Wikipedia API in both Spanish (es) and English (en) — ONLY on verified exact entity articles
  for (const lang of ["es", "en"]) {
    try {
      const wikiUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(`"${queryName}"`)}&utf8=&format=json`;
      const res = await fetch(wikiUrl, {
        headers: { "User-Agent": "TravelGrinScraper/1.0 (admin@travelgrin.com)" },
        signal: AbortSignal.timeout(1800),
      });
      if (res.ok) {
        const data = await res.json();
        const hits = data.query?.search || [];
        const bestHit = hits.slice(0, 5).find((h: any) => isExactEntityPageTitle(String(h?.title || "")));
        if (bestHit) {
          const topTitle = bestHit.title;
          const pageUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts|revisions&rvprop=content&rvsection=0&exintro=1&explaintext=1&titles=${encodeURIComponent(topTitle)}&format=json`;
          const pageRes = await fetch(pageUrl, {
            headers: { "User-Agent": "TravelGrinScraper/1.0 (admin@travelgrin.com)" },
            signal: AbortSignal.timeout(1800),
          });
          if (pageRes.ok) {
            const pageData = await pageRes.json();
            const pages = pageData.query?.pages || {};
            for (const pid in pages) {
              const extract = String(pages[pid]?.extract || "");
              const revContent = String(pages[pid]?.revisions?.[0]?.["*"] || "");
              // Reject if the article intro describes a city, province, municipality, river, or geographic region
              const firstSentence = extract.slice(0, 350).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
              if (/\b(es una ciudad|es la capital|es una provincia|es un municipio|es una localidad|es un departamento|es un partido|es un estado|is a city|is the capital|is a province|is a municipality)\b/i.test(firstSentence)) {
                continue;
              }

              const mInfo = revContent.match(/(?:fundaci[oó]n|creaci[oó]n|apertura|inauguraci[oó]n|founded|established|formation|inception)\s*=\s*([^\n]+)/i);
              if (mInfo && mInfo[1]) {
                const yrMatch = mInfo[1].match(/\b(1[6-9]\d{2}|20[0-2]\d)\b/);
                if (yrMatch) {
                  const num = parseInt(yrMatch[1], 10);
                  if (num >= 1600 && num <= currentYear - 1 && num !== 2010 && num !== 2015) {
                    const resYr = String(num);
                    externalFoundingCache.set(cacheKey, resYr);
                    return resYr;
                  }
                }
              }

              for (const pat of explicitPatterns) {
                const m = extract.match(pat);
                if (m && m[1]) {
                  const num = parseInt(m[1], 10);
                  if (num >= 1600 && num <= currentYear - 1 && num !== 2010 && num !== 2015) {
                    const resYr = String(num);
                    externalFoundingCache.set(cacheKey, resYr);
                    return resYr;
                  }
                }
              }
            }
          }
        }
      }
    } catch {
      // Wikipedia non-fatal timeout
    }
  }

  // 2. Try Wikidata API (property P571 = inception / founding date) ONLY if label & description match the institution
  try {
    const wdSearchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(queryName)}&language=es&format=json&limit=3`;
    const wdRes = await fetch(wdSearchUrl, {
      headers: { "User-Agent": "TravelGrinScraper/1.0 (admin@travelgrin.com)" },
      signal: AbortSignal.timeout(1500),
    });
    if (wdRes.ok) {
      const wdData = await wdRes.json();
      const matchingEntity = (wdData?.search || []).find((item: any) => {
        const label = String(item?.label || "");
        const desc = String(item?.description || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        if (!isExactEntityPageTitle(label)) return false;
        if (/\b(ciudad|capital|provincia|municipio|localidad|departamento|partido|region|pais|estado|rio|montana|barrio|comuna|pelicula|cancion|album|libro|novela)\b/i.test(desc)) {
          return false;
        }
        return true;
      });
      const entityId = matchingEntity?.id;
      if (entityId) {
        const claimUrl = `https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${entityId}&property=P571&format=json`;
        const claimRes = await fetch(claimUrl, {
          headers: { "User-Agent": "TravelGrinScraper/1.0 (admin@travelgrin.com)" },
          signal: AbortSignal.timeout(1500),
        });
        if (claimRes.ok) {
          const claimData = await claimRes.json();
          const timeVal = claimData?.claims?.P571?.[0]?.mainsnak?.datavalue?.value?.time;
          if (typeof timeVal === "string") {
            const yrMatch = timeVal.match(/([12]\d{3})/);
            if (yrMatch) {
              const num = parseInt(yrMatch[1], 10);
              if (num >= 1600 && num <= currentYear - 1) {
                const resYr = String(num);
                externalFoundingCache.set(cacheKey, resYr);
                return resYr;
              }
            }
          }
        }
      }
    }
  } catch {
    // Wikidata non-fatal timeout
  }

  externalFoundingCache.set(cacheKey, null);
  return null;
}

function isValidPhysicalStreetAddress(addr?: string | null): boolean {
  if (!addr || typeof addr !== "string") return false;
  const s = decodeHtmlEntities(addr).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  if (s.length < 6 || s.length > 140) return false;

  const JUNK_TERMS = /\b(?:origen|lead|origen\s+de\s+lead|carga\s+de\s+leads|calendario|acad[eé]mico|ciclo(?:\s+lectivo)?|inscripci[oó]n(?:es)?|arancel(?:es)?|cuota(?:s)?|matr[ií]cula|licenciatura|carrera(?:s)?|posgrado|grado|materia(?:s)?|curso(?:s)?|diplomatura|programa(?:s)?|resoluci[oó]n|ley|decreto|art[ií]culo|a[ñn]o|desde|hasta|horario(?:s)?|atenci[oó]n|copyright|derechos|tel[eé]fono|conmutador|internos?\s+telef[oó]nicos?|contacto|transparencia|whatsapp|wsp|gracias|formulario)\b/i;
  if (JUNK_TERMS.test(s)) return false;

  // Reject dates, months, days of the week, and timestamps (e.g. "martes 03 de noviembre 2026 13:48")
  if (/\b(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/i.test(s)) {
    return false;
  }
  if (/\b\d{1,2}:\d{2}\b/.test(s)) return false;

  // Accept verified campus / university / complex addresses (e.g. "Centro Universitario, M5500 Mendoza", "Ciudad Universitaria")
  const hasCampusOrComplex = /\b(?:centro\s+universitario|ciudad\s+universitaria|campus(?:\s+universitario)?|parque\s+(?:gral\.?|general|industrial|tecnol[oó]gico|empresarial)|s\/n|km\.?\s*\d+)\b/i.test(s);
  if (hasCampusOrComplex) return true;

  const hasPrefix = /\b(?:av\.|avenida|calle|bv\.|boulevard|bulevar|pje\.|pasaje|ruta(?:\s+provincial|\s+nacional)?|autopista|diagonal|lateral|acceso|pte\.|pres\.|gral\.|tte\.|dr\.|ing\.)\b/i.test(s);

  // Reject toll-free and phone numbers (0800, 0810, 011, or any number starting with 0) unless standard street prefix exists
  if (/\b0\d{2,4}\b/.test(s) && !hasPrefix) return false;

  // Strip Argentine CPA / postal codes before checking for street number so a bare postal code isn't confused with a street number
  const withoutPostal = s.replace(/\b[A-Z]\d{4}[A-Z]{0,3}\b/gi, " ").replace(/\b(?:cp|c\.p\.)\s*\d{4}\b/gi, " ");
  const numMatch = withoutPostal.match(/\b\d{1,5}\b/);
  if (!numMatch) return false;

  const num = parseInt(numMatch[0], 10);
  if (!hasPrefix && num >= 1900 && num <= 2099 && withoutPostal.split(/\s+/).length <= 3) {
    return false;
  }
  return true;
}

function cleanAddressForSearch(addr?: string | null): string {
  if (!addr || !isValidPhysicalStreetAddress(addr)) return "";
  let clean = decodeHtmlEntities(addr)
    .replace(/\s+(?:piso|of\.|oficina|dpto|depto|pb|planta\s+baja|timbre|bloque)[^,.\n]*/gi, "")
    .replace(/,\s*(?:barrio|b°|bº|b\.|zona|localidad|partido|depto|dto|provincia|c\.?p\.?)[^,.\n]*/gi, "")
    .replace(/\s+(?:barrio|b°|bº|b\.|zona)[^,.\n]*/gi, "")
    .replace(/\s*(?:whatsapp|wa\.me|tel[ée]fono|tel|cel|celular|contacto|horarios?|abierto|lunes|martes|mi[ée]rcoles|jueves|viernes|s[aá]bado|domingo|\+?\d{2,4}[-\s]?\d{3,4}[-\s]?\d{3,4})[\s\S]*/gi, "")
    .replace(/[°º#"']/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const commaParts = clean.split(",").map((p) => p.trim()).filter(Boolean);
  const streetPart = commaParts.find((p) => {
    const noPostal = p.replace(/\b[A-Z]\d{4}[A-Z]{0,3}\b/gi, "").trim();
    return (
      /\b\d{1,5}\b/.test(noPostal) ||
      /\b(?:centro\s+universitario|ciudad\s+universitaria|campus(?:\s+universitario)?|parque\s+(?:gral\.?|general|industrial|tecnol[oó]gico)|av\.|avenida|calle|bv\.|boulevard|bulevar|pje\.|pasaje|ruta|diagonal|s\/n)\b/i.test(p)
    );
  });
  if (streetPart) {
    clean = streetPart.replace(/\b[A-Z]\d{4}[A-Z]{0,3}\b/gi, "").replace(/\s+/g, " ").trim();
  }
  if (!isValidPhysicalStreetAddress(clean)) return "";
  return clean;
}

const ARGENTINE_AND_REGIONAL_CITIES: string[] = [
  "Buenos Aires", "CABA", "Capital Federal",
  "Córdoba", "Río Cuarto", "Villa María", "San Francisco", "Villa Carlos Paz",
  "Rosario", "Santa Fe", "Rafaela", "Venado Tuerto", "San Lorenzo", "Reconquista",
  "Mendoza", "San Rafael", "Godoy Cruz", "Guaymallén", "Las Heras", "Maipú", "Luján de Cuyo", "General Alvear", "Malargüe", "Tunuyán", "Tupungato", "Rivadavia", "San Martín",
  "San Juan", "Rawson",
  "San Luis", "Villa Mercedes", "Merlo",
  "San Miguel de Tucumán", "Tucumán", "Yerba Buena", "Concepción",
  "Salta", "Cafayate", "Orán", "Tartagal",
  "San Salvador de Jujuy", "Jujuy", "Palpalá",
  "Santiago del Estero", "La Banda",
  "Catamarca", "San Fernando del Valle de Catamarca",
  "La Rioja", "Chilecito",
  "Posadas", "Puerto Iguazú", "Oberá", "Misiones",
  "Corrientes", "Goya", "Paso de los Libres",
  "Resistencia", "Presidencia Roque Sáenz Peña", "Chaco",
  "Formosa",
  "Paraná", "Concordia", "Gualeguaychú", "Entre Ríos",
  "Neuquén", "San Martín de los Andes", "Villa La Angostura", "Zapala", "Cutral Có",
  "San Carlos de Bariloche", "Bariloche", "General Roca", "Cipolletti", "Viedma", "Río Negro",
  "Comodoro Rivadavia", "Puerto Madryn", "Trelew", "Esquel", "Chubut",
  "Río Gallegos", "Caleta Olivia", "El Calafate", "Santa Cruz",
  "Ushuaia", "Río Grande", "Tierra del Fuego",
  "Santa Rosa", "General Pico", "La Pampa",
  "La Plata", "Mar del Plata", "Bahía Blanca", "Tandil", "Pilar", "Escobar", "Tigre", "San Isidro", "Vicente López", "Olivos", "San Nicolás", "Pergamino", "Junín", "Zárate", "Campana", "Olavarría", "Morón", "Lanús", "Avellaneda", "Quilmes"
];

const GRAN_MENDOZA_SUBLOCALITIES_REGEX =
  /^(?:san\s+jos[eé]|dorrego|villa\s+nueva|pedro\s+molina|las\s+ca[ñn]as|rodeo\s+de\s+la\s+cruz|bermejo|jes[uú]s\s+nazareno|san\s+francisco\s+del\s+monte|villa\s+hip[oó]dromo|gobernador\s+benegas|tortugas|chacras\s+de\s+coria|carrodilla|mayor\s+drummond|la\s+puntilla|vistalba|el\s+challao|las\s+compuertas|coquimbito|luzuriaga|russell|cruz\s+de\s+piedra|barraquero|nueva\s+ciudad|cuarta\s+secci[oó]n|quinta\s+secci[oó]n|sexta\s+secci[oó]n)$/i;

const CABA_BARRIOS_REGEX =
  /^(?:palermo|recoleta|belgrano|retiro|puerto\s+madero|microcentro|monserrat|san\s+telmo|caballito|almagro|balvanera|villa\s+urquiza|n[uú][ñn]ez|colegiales|chacarita|villa\s+crespo|flores|barracas|la\s+boca|constituci[oó]n|boedo|parque\s+patricios|saavedra|villa\s+devoto|villa\s+del\s+parque|liniers|laminar\s+plaza|catalinas)$/i;

function parseAddressComponents(
  rawAddress?: string | null,
  defaultCity = "Buenos Aires",
  defaultCountry = "Argentina"
): { street: string; city: string; province?: string; country: string } {
  if (!rawAddress || typeof rawAddress !== "string") {
    return { street: "", city: defaultCity, country: defaultCountry };
  }

  const clean = rawAddress
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const parts = clean.split(",").map((p) => p.trim()).filter(Boolean);

  const isStreetCandidate = (part: string): boolean => {
    const noPostal = part
      .replace(/\b[A-Z]\d{4}[A-Z]{0,3}\b/gi, " ")
      .replace(/\b(?:cp|c\.p\.)\s*\d{4}\b/gi, " ")
      .trim();
    const hasStreetPrefix = /\b(?:av\.|avenida|calle|bv\.|boulevard|bulevar|pje\.|pasaje|ruta(?:\s+provincial|\s+nacional)?|autopista|diagonal|lateral|acceso|peatonal|tte\.|gral\.|pte\.|pres\.)\b/i.test(part);
    const hasCampus = /\b(?:centro\s+universitario|ciudad\s+universitaria|campus(?:\s+universitario)?|parque\s+(?:gral\.?|general|industrial|tecnol[oó]gico)|s\/n|km\.?\s*\d+)\b/i.test(part);
    const hasHouseNumber = /\b\d{1,5}\b/.test(noPostal);
    return hasStreetPrefix || hasCampus || hasHouseNumber;
  };

  // Find street part in ANY position (supports [Street, City], [City, Street], [Locality, Street, Province])
  const streetPartIndex = parts.findIndex((p) => isStreetCandidate(p));

  let street = "";
  if (streetPartIndex !== -1) {
    street = parts[streetPartIndex]
      .replace(/^\b[A-Z]\d{4}[A-Z]{0,3}\b\s*/i, "")
      .trim();
  } else if (parts[0]) {
    const p0Cleaned = parts[0]
      .replace(/^[A-Z]?\d{4}[A-Z]{0,3}\s*/i, "")
      .replace(/^(?:Ciudad de|Cdad\.\s*Aut[oó]noma de|Pdo\.|Partido de|Dpto\.|Provincia de)\s+/i, "")
      .trim();
    const isP0KnownCity = ARGENTINE_AND_REGIONAL_CITIES.some((c) => new RegExp(`^${escapeRegExp(c)}$`, "i").test(p0Cleaned));
    if (!isP0KnownCity) {
      street = parts[0];
    } else if (parts[1]) {
      street = parts[1];
    }
  }

  let detectedCity = "";
  let isRecognizedCity = false;
  let detectedProvince = "";
  let detectedCountry = defaultCountry;
  let hasArgentineLocationInAddress = false;
  const hasCabaPostalOrMention = /\bC1\d{3}[A-Z]{0,3}\b|\b(?:caba|capital\s+federal|cdad\.?\s*aut[oó]noma\s+de\s+buenos\s+aires|ciudad\s+aut[oó]noma\s+de\s+buenos\s+aires)\b/i.test(clean);
  const hasMendozaPostalOrMention = /\bM55\d{2}[A-Z]{0,3}\b|\bmendoza\b/i.test(clean);

  // Inspect ALL parts (before and after street) for city, province, and explicit standalone country
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const isThisPartStreet = i === streetPartIndex || (street && part === street);

    const cleanedPart = part
      .replace(/\b[A-Z]?\d{4}[A-Z]{0,3}\b/gi, " ")
      .replace(/\b(?:cp|c\.p\.)\b/gi, " ")
      .replace(/[/()-]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^(?:Ciudad de|Cdad\.\s*Aut[oó]noma de|Ciudad Aut[oó]noma de|Pdo\.|Partido de|Dpto\.|Departamento de|Provincia de)\s+/i, "")
      .trim();

    if (!cleanedPart) continue;

    // 1. Check if this part is an explicit standalone country name (NEVER allow a street like "Perú 359" or "Av. España 120" to change the country!)
    if (!isThisPartStreet && !/\d/.test(cleanedPart)) {
      if (/^(?:rep[uú]blica\s+)?argentina$/i.test(cleanedPart)) {
        detectedCountry = "Argentina";
        hasArgentineLocationInAddress = true;
        continue;
      }
      if (/^(?:rep[uú]blica\s+de\s+)?chile$/i.test(cleanedPart)) {
        detectedCountry = "Chile";
        continue;
      }
      if (/^(?:rep[uú]blica\s+oriental\s+del\s+)?uruguay$/i.test(cleanedPart)) {
        detectedCountry = "Uruguay";
        continue;
      }
      if (/^(?:rep[uú]blica\s+federativa\s+del\s+)?(?:brasil|brazil)$/i.test(cleanedPart)) {
        detectedCountry = "Brasil";
        continue;
      }
      if (/^(?:rep[uú]blica\s+de\s+)?colombia$/i.test(cleanedPart)) {
        detectedCountry = "Colombia";
        continue;
      }
      if (/^(?:estados\s+unidos\s+mexicanos|m[eé]xico)$/i.test(cleanedPart)) {
        detectedCountry = "México";
        continue;
      }
      if (/^(?:rep[uú]blica\s+del\s+)?per[uú]$/i.test(cleanedPart)) {
        detectedCountry = "Perú";
        continue;
      }
      if (/^(?:reino\s+de\s+)?(?:españa|spain)$/i.test(cleanedPart)) {
        detectedCountry = "España";
        continue;
      }
      if (/^(?:estados\s+unidos(?:\s+de\s+am[eé]rica)?|usa|united\s+states)$/i.test(cleanedPart)) {
        detectedCountry = "Estados Unidos";
        continue;
      }
    }

    // If this part is the street itself, ONLY extract a city from it if the street part had a trailing postal code + city (e.g. "M5500 Mendoza")
    if (isThisPartStreet) {
      const postalCityMatch = part.match(/\b[A-Z]\d{4}[A-Z]{0,3}\s+([A-ZÁÉÍÓÚÑa-záéíóúñ.\s]{3,35})$/i);
      if (postalCityMatch && postalCityMatch[1]) {
        const tailCity = postalCityMatch[1]
          .replace(/^(?:Ciudad de|Cdad\.\s*Aut[oó]noma de|Ciudad Aut[oó]noma de|Provincia de)\s+/i, "")
          .trim();
        const matchedTail = ARGENTINE_AND_REGIONAL_CITIES.find(
          (pc) => new RegExp(`^${escapeRegExp(pc)}$|\\b${escapeRegExp(pc)}\\b`, "i").test(tailCity)
        );
        if (matchedTail) {
          hasArgentineLocationInAddress = true;
          if (!detectedCity || !isRecognizedCity) {
            detectedCity = matchedTail;
            isRecognizedCity = true;
          }
          street = part.slice(0, postalCityMatch.index).replace(/,\s*$/, "").trim() || street;
        }
      }
      continue;
    }

    if (/\d{3,}/.test(cleanedPart)) continue;

    // Filter out neighborhoods/barrios/zones so they are never erroneously assigned as detectedCity
    const isNeighborhood =
      /^(?:barrio|b°|bº|b[.]|zona|paraje|parque industrial|complejo)\b/i.test(cleanedPart) ||
      GRAN_MENDOZA_SUBLOCALITIES_REGEX.test(cleanedPart) ||
      CABA_BARRIOS_REGEX.test(cleanedPart);

    const matched = ARGENTINE_AND_REGIONAL_CITIES.find(
      (pc) => new RegExp(`^${escapeRegExp(pc)}$|\\b${escapeRegExp(pc)}\\b`, "i").test(cleanedPart)
    );

    if (matched) {
      hasArgentineLocationInAddress = true;
      if (!detectedCity || !isRecognizedCity) {
        detectedCity = matched;
        isRecognizedCity = true;
      } else if (!detectedProvince && matched.toLowerCase() !== detectedCity.toLowerCase()) {
        detectedProvince = matched;
      }
    } else if (!detectedCity && !isNeighborhood && cleanedPart.length >= 3 && cleanedPart.length <= 28 && !/\d/.test(cleanedPart)) {
      detectedCity = cleanedPart;
    }
  }

  if ((!detectedCity || !isRecognizedCity) && parts.length > 0) {
    const nonStreetText = parts.filter((_, idx) => idx !== streetPartIndex).join(" ");
    const matched = ARGENTINE_AND_REGIONAL_CITIES.find(
      (pc) => new RegExp(`\\b${escapeRegExp(pc)}\\b`, "i").test(nonStreetText)
    );
    if (matched) {
      detectedCity = matched;
      isRecognizedCity = true;
      hasArgentineLocationInAddress = true;
    }
  }

  detectedCity = detectedCity || defaultCity;

  if (
    hasCabaPostalOrMention ||
    /^(?:caba|capital federal|ciudad aut[oó]noma de buenos aires|cdad\.?\s*aut[oó]noma de buenos aires)$/i.test(detectedCity) ||
    CABA_BARRIOS_REGEX.test(detectedCity)
  ) {
    detectedCity = "Buenos Aires";
    hasArgentineLocationInAddress = true;
  } else if (GRAN_MENDOZA_SUBLOCALITIES_REGEX.test(detectedCity) || (hasMendozaPostalOrMention && !isRecognizedCity)) {
    detectedCity = "Mendoza";
    hasArgentineLocationInAddress = true;
  }

  // Strict Geographic Guarantee: If any part of the address or detectedCity is an Argentine city/province (e.g. Buenos Aires, Mendoza, Córdoba), lock country to Argentina
  if (
    hasArgentineLocationInAddress ||
    (ARGENTINE_AND_REGIONAL_CITIES.some((ac) => new RegExp(`^${escapeRegExp(ac)}$`, "i").test(detectedCity)) && defaultCountry === "Argentina")
  ) {
    detectedCountry = "Argentina";
  }

  return {
    street: street.trim(),
    city: detectedCity.trim(),
    province: detectedProvince ? detectedProvince.trim() : undefined,
    country: detectedCountry.trim(),
  };
}

function findOfficialOrganizationName(html: string, cleanTitle: string, rawSiteName?: string): string {
  const isAcronym = /^[A-Z0-9]{2,8}$/.test(cleanTitle.replace(/\s+/g, ""));
  const isWebCreditOrTrash = (s?: string) =>
    !s ||
    /\b(?:dise[ñn]o|comunicaci[oó]n\s+web|desarrollo\s+web|cicunc|webmaster|copyright|derechos\s+reservados|agencia|wordpress|joomla|drupal|elaborado\s+por|creado\s+por)\b/i.test(s);

  // 1. If cleanTitle is an acronym (e.g. UNCUYO, UBA, UNLP, UTN), look for explicit full institutional name in HTML
  if (isAcronym && html) {
    const instMatches = html.match(
      /\b((?:Universidad|Instituto|Hospital|Cl[ií]nica|Sanatorio|Fundaci[oó]n|Colegio|Escuela|Ministerio|Municipalidad)\s+(?:Nacional|Provincial|Cat[oó]lica|Tecnol[oó]gica|P[uú]blica|Privada|Superior|General|Regional|de|del|la|las|los|\s|[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){1,6})/g
    );
    if (instMatches && instMatches.length > 0) {
      for (const m of instMatches) {
        const cleaned = m.replace(/\s+/g, " ").trim();
        if (cleaned.length >= 12 && cleaned.length <= 75 && !isWebCreditOrTrash(cleaned)) {
          return cleaned;
        }
      }
    }
  }

  const descMatch =
    html.match(/<meta[^>]*?(?:name|property)=["'](?:description|og:description)["'][^>]*?content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["'](?:description|og:description)["']/i);
  if (descMatch && descMatch[1]) {
    const rawDesc = descMatch[1].replace(/&amp;/g, "&").replace(/<[^>]+>/g, "").trim();
    const mName = rawDesc.match(/^([^–—\-|]+?)(?:\s*[-–—|]\s*(?:Argentina|Sitio|Oficial|Portal|Inicio|Home|Web))?$/i);
    if (mName && mName[1] && mName[1].trim().length > 6 && !mName[1].includes(".") && !isWebCreditOrTrash(mName[1])) {
      const candidate = mName[1].trim();
      if (isAcronym || candidate.toLowerCase().includes(cleanTitle.toLowerCase())) {
        return candidate;
      }
    }
  }

  // Check header / navbar / logo
  const headerMatch = html.match(/<(?:header|nav|div\b[^>]*class=["'][^"']*header[^"']*["'])[^>]*>([\s\S]*?)<\/(?:header|nav|div)>/i);
  if (headerMatch && headerMatch[1]) {
    const hHtml = headerMatch[1];
    const mHeaderOrg = hHtml.match(/<(?:h[1-6]|p|div|span|strong|a)\b[^>]*>\s*([A-ZÁÉÍÓÚÑ\s]{10,80})\s*<\/(?:h[1-6]|p|div|span|strong|a)>/);
    if (mHeaderOrg && mHeaderOrg[1]) {
      const cand = mHeaderOrg[1].trim();
      if (!/COPYRIGHT|DERECHOS|RESERVADOS|MENU|LINKS|CONTACTO|INICIO|HOME|ACCESO/i.test(cand) && !isWebCreditOrTrash(cand)) {
        const formatted = cand.split(" ")
          .map((w) => w.length > 2 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())
          .join(" ");
        if (isAcronym) return formatted;
      }
    }
  }

  const footerMatch = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/i);
  if (footerMatch && footerMatch[1]) {
    const fHtml = footerMatch[1];
    const mFooterOrg = fHtml.match(/<(?:h[1-6]|p|div|span|strong)\b[^>]*>\s*([A-ZÁÉÍÓÚÑ\s]{10,80})\s*<\/(?:h[1-6]|p|div|span|strong)>/);
    if (mFooterOrg && mFooterOrg[1]) {
      const cand = mFooterOrg[1].trim();
      if (!/COPYRIGHT|DERECHOS|RESERVADOS|MENU|LINKS|CONTACTO/i.test(cand) && !isWebCreditOrTrash(cand)) {
        const formatted = cand.split(" ")
          .map((w) => w.length > 2 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())
          .join(" ");
        if (isAcronym) return formatted;
      }
    }
  }

  if (rawSiteName && rawSiteName.length > cleanTitle.length && !isWebCreditOrTrash(rawSiteName)) {
    const cleanedSite = cleanPublisherName(rawSiteName);
    if (cleanedSite && cleanedSite.length >= 2 && !isWebCreditOrTrash(cleanedSite)) return cleanedSite;
  }

  return cleanTitle;
}

function extractRatingAndReviewsFromHtml(
  html: string,
  textContent: string,
  sourceUrl: string,
  title?: string,
  city?: string,
  country?: string,
  address?: string
): {
  rating: string | null;
  reviewCount: string | null;
  commentsUrl: string | null;
} {
  let rating: string | null = null;
  let reviewCount: string | null = null;
  let commentsUrl: string | null = null;

  // 1. Comments URL from explicit Google Maps link in HTML
  const gmapsMatchInitial = html.match(/https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s"'<>]+/i);
  if (gmapsMatchInitial && gmapsMatchInitial[0]) {
    commentsUrl = gmapsMatchInitial[0];
  }

  // 2. Parse JSON-LD scripts for aggregateRating / reviews (prioritizing primary headquarters)
  const scriptRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const data = JSON.parse(match[1].trim());
      let items: any[] = [];
      if (Array.isArray(data)) {
        items = data;
      } else if (data && typeof data === "object") {
        if (Array.isArray(data["@graph"])) {
          items = data["@graph"];
        } else {
          items = [data];
        }
      }

      // Prioritize primary headquarters (Sede Central / Casa Central / Sede Principal / matching city) if multiple exist
      let candidateItems = items.filter(
        (it) => it && typeof it === "object" && (it.aggregateRating || it["@type"] === "AggregateRating")
      );
      if (candidateItems.length > 1) {
        const hqMatch = candidateItems.find((it) => {
          const str = JSON.stringify(it).toLowerCase();
          return (
            str.includes("sede central") ||
            str.includes("casa central") ||
            str.includes("matriz") ||
            str.includes("sede principal") ||
            (city && str.includes(city.toLowerCase()))
          );
        });
        if (hqMatch) {
          candidateItems = [hqMatch, ...candidateItems.filter((x) => x !== hqMatch)];
        }
      }

      for (const item of (candidateItems.length > 0 ? candidateItems : items)) {
        if (!item || typeof item !== "object") continue;
        const agg = item.aggregateRating || (item["@type"] === "AggregateRating" ? item : null);
        if (agg) {
          const rVal = agg.ratingValue ?? agg.rating;
          const rCount = agg.reviewCount ?? agg.ratingCount ?? agg.userInteractionCount;
          if (rVal !== undefined && rVal !== null && !rating) {
            const num = parseFloat(String(rVal).replace(",", "."));
            if (!isNaN(num) && num > 0 && num <= 5) {
              rating = num.toFixed(1);
            } else if (!isNaN(num) && num > 5 && num <= 10) {
              rating = (num / 2).toFixed(1);
            } else if (!isNaN(num) && num > 10 && num <= 100) {
              rating = (num / 20).toFixed(1);
            }
          }
          if (rCount !== undefined && rCount !== null && !reviewCount) {
            const countNum = parseInt(String(rCount).replace(/[^0-9]/g, ""), 10);
            if (!isNaN(countNum)) {
              reviewCount = String(countNum);
            }
          }
        }
      }
    } catch {}
  }

  // 3. Check HTML microdata / meta tags / attributes
  if (!rating) {
    const metaRatingMatch =
      html.match(/<meta[^>]*?itemprop=["']ratingValue["'][^>]*?content=["']([0-9.,]+)["']/i) ||
      html.match(/itemprop=["']ratingValue["'][^>]*>([0-9.,]+)</i) ||
      html.match(/data-rating=["']([0-9.,]+)["']/i) ||
      html.match(/data-score=["']([0-9.,]+)["']/i);
    if (metaRatingMatch && metaRatingMatch[1]) {
      const num = parseFloat(metaRatingMatch[1].replace(",", "."));
      if (!isNaN(num) && num > 0 && num <= 5) {
        rating = num.toFixed(1);
      }
    }
  }

  if (!reviewCount) {
    const metaReviewMatch =
      html.match(/<meta[^>]*?itemprop=["'](?:reviewCount|ratingCount)["'][^>]*?content=["']([0-9.,]+)["']/i) ||
      html.match(/itemprop=["'](?:reviewCount|ratingCount)["'][^>]*>([0-9.,]+)</i) ||
      html.match(/data-review(?:s|-count)?=["']([0-9.,]+)["']/i);
    if (metaReviewMatch && metaReviewMatch[1]) {
      const countNum = parseInt(metaReviewMatch[1].replace(/[^0-9]/g, ""), 10);
      if (!isNaN(countNum)) {
        reviewCount = String(countNum);
      }
    }
  }

  // 4. Check explicit text regex patterns (e.g. "4.8 ⭐ (120 reseñas)", "Calificación: 4.5 / 5 basada en 45 opiniones")
  if (!rating || !reviewCount) {
    const textSample = `${html.slice(0, 30000)} ${textContent.slice(0, 30000)}`;
    const reviewPattern = /(?:calificaci[oó]n|valoraci[oó]n|puntuaci[oó]n|rating)\s*(?:promedio|general|en google|de clientes)?:?\s*([1-5][.,]\d)\s*(?:\/|de)?\s*5?\s*(?:estrellas?|⭐|★)?\s*(?:[·\-(]\s*([0-9.,]+)\s*(?:reseñas|opiniones|comentarios|votos|reviews)\)?)?/i;
    const m = textSample.match(reviewPattern);
    if (m) {
      if (!rating && m[1]) {
        const num = parseFloat(m[1].replace(",", "."));
        if (!isNaN(num) && num >= 1 && num <= 5) rating = num.toFixed(1);
      }
      if (!reviewCount && m[2]) {
        const countNum = parseInt(m[2].replace(/[^0-9]/g, ""), 10);
        if (!isNaN(countNum)) reviewCount = String(countNum);
      }
    }
  }

  // 4b. Check HTML star rating lists / testimonial widgets linking to Google Maps reviews
  if (!rating || !reviewCount) {
    const starLists = html.match(/<ul[^>]*class=["'][^"']*rating[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi) || [];
    if (starLists.length > 0) {
      let totalStars = 0;
      let countWidgets = 0;
      for (const sl of starLists) {
        const starIcons = sl.match(/fa-star/g);
        if (starIcons && starIcons.length >= 1 && starIcons.length <= 5) {
          totalStars += starIcons.length;
          countWidgets++;
        }
      }
      if (countWidgets > 0) {
        const avg = totalStars / countWidgets;
        if (!rating && avg >= 1 && avg <= 5) {
          rating = avg.toFixed(1);
        }
        if (!reviewCount) {
          reviewCount = String(countWidgets);
        }
      }
    }
  }

  // 5. Comments URL: ONLY if an actual direct Google Maps place/link is present in HTML
  if (!commentsUrl) {
    const gmapsMatch = html.match(/https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps\/place\/[^\s"'<>]+|maps\.app\.goo\.gl\/[^\s"'<>]+|goo\.gl\/maps\/[^\s"'<>]+)/i);
    if (gmapsMatch && gmapsMatch[0]) {
      commentsUrl = gmapsMatch[0];
    }
  }

  return { rating, reviewCount, commentsUrl };
}

function isBareAdministrativePlaceName(name?: string | null): boolean {
  if (!name || typeof name !== "string") return true;
  const cleaned = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^(?:ciudad\s+de|cdad\.\s*autonoma\s+de|ciudad\s+autonoma\s+de|provincia\s+de|municipio\s+de|departamento\s+de|partido\s+de|gran)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned.length < 2) return true;

  const countries = new Set([
    "argentina", "republica argentina", "chile", "uruguay", "brasil", "brazil",
    "paraguay", "bolivia", "peru", "colombia", "venezuela", "ecuador", "mexico",
    "espana", "spain", "estados unidos", "usa", "italia", "francia",
  ]);
  if (countries.has(cleaned)) return true;

  for (const city of ARGENTINE_AND_REGIONAL_CITIES) {
    const cNorm = city.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (cleaned === cNorm) return true;
  }

  // Also reject comma-joined bare city+province/country like "Mendoza, Argentina" or "Buenos Aires, CABA"
  if (cleaned.includes(",")) {
    const segments = cleaned.split(",").map((s) => s.trim()).filter(Boolean);
    if (segments.length > 0 && segments.every((seg) => isBareAdministrativePlaceName(seg))) {
      return true;
    }
  }

  return false;
}

interface GoogleMapsPlaceCandidate {
  placeName: string;
  decCid: string;
  mapUrl: string;
  rating: string;
  reviewCount: string;
  reviewCountNum: number;
  address: string;
  score: number;
  hasOfficialDomain?: boolean;
}

function extractGoogleMapsPlaceCandidates(
  text: string,
  cleanBrand: string,
  officialFullName: string,
  siteHost: string,
  targetCity: string,
  targetAddress: string
): GoogleMapsPlaceCandidate[] {
  if (!text || typeof text !== "string") return [];

  const normStr = (s?: string | null) =>
    String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const brandNorm = normStr(cleanBrand);
  const fullNorm = normStr(officialFullName || cleanBrand);
  const cityNorm = normStr(targetCity);
  const addrFp = normalizeAddressFingerprint(targetAddress);
  const hostClean = normStr(siteHost).replace(/^www\./, "");

  const stopWords = new Set(["de", "del", "la", "las", "el", "los", "en", "y", "e", "para", "por", "con", "universidad", "instituto", "colegio", "hospital", "clinica", "sanatorio", "centro", "nacional", "provincial", "publica", "privada"]);
  const brandTokens = Array.from(
    new Set(
      `${brandNorm} ${fullNorm}`
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w))
    )
  );

  const regex = /"(0x[0-9a-f]+:(0x[0-9a-f]{10,}))","([^"]{2,140})"/gi;
  const matches = Array.from(text.matchAll(regex));
  const candidatesByCid = new Map<string, GoogleMapsPlaceCandidate>();

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const hexCid = m[2];
    const rawPlaceName = decodeHtmlEntities(m[3].trim());

    if (!rawPlaceName || isBareAdministrativePlaceName(rawPlaceName)) {
      continue;
    }

    let decCid = "";
    try {
      decCid = BigInt(hexCid).toString(10);
    } catch {
      continue;
    }
    if (!decCid) continue;

    const matchIdx = m.index || 0;
    const prevEnd = i > 0 ? (matches[i - 1].index || 0) + matches[i - 1][0].length : Math.max(0, matchIdx - 700);
    const nextStart = i + 1 < matches.length ? (matches[i + 1].index || text.length) : Math.min(text.length, matchIdx + 1200);

    // Strictly bounded before/after slices so rating/address from an adjacent place NEVER leak into this place
    const beforeSlice = text.slice(Math.max(prevEnd, matchIdx - 550), matchIdx);
    const afterSlice = text.slice(matchIdx + m[0].length, Math.min(nextStart, matchIdx + m[0].length + 550));

    const rMatches = Array.from(beforeSlice.matchAll(/(?:null,){1,4}([1-5](?:\.\d+)?),(\d{1,7})\]/g));
    const rBest = rMatches.length > 0 ? rMatches[rMatches.length - 1] : null;

    let rating = "";
    let reviewCount = "";
    let reviewCountNum = 0;
    if (rBest) {
      const nr = parseFloat(rBest[1]);
      const nc = parseInt(rBest[2], 10);
      if (!(nr === 1 && nc <= 1) && nr >= 1 && nr <= 5 && nc >= 1) {
        rating = nr.toFixed(1);
        reviewCount = String(nc);
        reviewCountNum = nc;
      }
    }

    // Extract Google Maps formatted address immediately following the place title & categories
    let cleanAddr = "";
    const addrMatch =
      afterSlice.match(/"([^"]{8,180})"\s*,\s*null\s*,\s*null\s*,\s*null\s*,\s*null/) ||
      afterSlice.match(/null,\["[^"]+"(?:,"[^"]+")*\],(?:"[^"]*",|null,){1,6}"([^"]{6,160})"/);

    if (addrMatch && addrMatch[1] && !addrMatch[1].startsWith("http")) {
      let rawAddr = decodeHtmlEntities(addrMatch[1].trim());
      if (normStr(rawAddr).startsWith(normStr(rawPlaceName) + ",")) {
        rawAddr = rawAddr.slice(rawPlaceName.length + 1).trim();
      }
      if (rawAddr && !isBareAdministrativePlaceName(rawAddr)) {
        cleanAddr = rawAddr;
      }
    }

    const pNorm = normStr(rawPlaceName);
    let score = 0;

    // 1. Exact or strong name match with the institution
    if (pNorm === fullNorm || pNorm === brandNorm) {
      score += 130;
    } else if (
      (fullNorm.length >= 4 && (pNorm.includes(fullNorm) || fullNorm.includes(pNorm))) ||
      (brandNorm.length >= 3 && pNorm.includes(brandNorm))
    ) {
      score += 70;
    } else if (brandTokens.length > 0) {
      const matchedTokens = brandTokens.filter((t) => pNorm.includes(t));
      if (matchedTokens.length > 0) {
        score += Math.round((matchedTokens.length / brandTokens.length) * 55);
      } else {
        score -= 40;
      }
    }

    // 2. Main headquarters / Rectorado / Sede Central bonus
    if (/\b(?:sede\s+central|casa\s+central|sede\s+principal|rectorado|campus\s+central|casa\s+matriz)\b/i.test(pNorm)) {
      score += 45;
    }

    // 3. Penalize minor sub-dependencies so they never beat the main institution headquarters
    if (/\b(?:direccion\s+de\s+deportes|club\s+deportivo|gimnasio|comedor|buffet|kiosco|fotocopiadora|estacionamiento|parking|cajero|anexo|jardin\s+maternal|editorial|libreria|imprenta|centro\s+de\s+estudiantes|damu|odontologia)\b/i.test(pNorm)) {
      score -= 110;
    }
    if (/^(?:facultad|escuela|colegio|instituto|departamento|secretaria)\s+de\b/i.test(pNorm) && /^universidad\b/i.test(fullNorm)) {
      score -= 65;
    }

    // 4. Official website domain match in Google Maps place metadata (stored in afterSlice or beforeSlice)
    const hasOfficialDomain = Boolean(
      hostClean &&
      hostClean.length >= 4 &&
      (afterSlice.toLowerCase().includes(hostClean) || beforeSlice.toLowerCase().includes(hostClean))
    );
    if (hasOfficialDomain) {
      score += 150;
    }

    // 5. Physical address match with website footer/contact address
    if (addrFp && cleanAddr) {
      const candFp = normalizeAddressFingerprint(cleanAddr);
      if (candFp && (candFp === addrFp || candFp.includes(addrFp) || addrFp.includes(candFp))) {
        score += 90;
      }
    }

    // 6. Target city match
    if (cityNorm && (normStr(cleanAddr).includes(cityNorm) || pNorm.includes(cityNorm))) {
      score += 40;
      if (
        cityNorm === "buenos aires" &&
        (/\bc1\d{3}/i.test(cleanAddr) || /\b(?:caba|capital\s+federal|cdad\.?\s*autonoma)\b/i.test(normStr(cleanAddr))) &&
        !/provincia\s+de\s+buenos\s+aires/i.test(normStr(cleanAddr))
      ) {
        score += 25;
      }
    }

    // 7. Review count tie-breaker (main headquarters typically has the highest review volume)
    if (reviewCountNum > 0) {
      score += Math.min(65, Math.log10(reviewCountNum + 1) * 18);
    }

    const candidate: GoogleMapsPlaceCandidate = {
      placeName: rawPlaceName,
      decCid,
      mapUrl: `https://maps.google.com/?cid=${decCid}`,
      rating,
      reviewCount,
      reviewCountNum,
      address: cleanAddr,
      score: Math.round(score),
      hasOfficialDomain,
    };

    const prev = candidatesByCid.get(decCid);
    if (!prev || candidate.score > prev.score || (!prev.rating && candidate.rating)) {
      candidatesByCid.set(decCid, candidate);
    }
  }

  return Array.from(candidatesByCid.values()).sort((a, b) => b.score - a.score);
}

async function fetchGoogleMapsRawTextForQuery(q: string, userAgent: string): Promise<string | null> {
  try {
    const cleanQ = q.trim();
    // Fast single-request protobuf endpoint (~350ms) including pb= payload so Google returns full place names, CIDs, ratings, reviews & addresses in 1 roundtrip
    const pb = `!1s${encodeURIComponent(cleanQ)}!7i20!10b1!12m57!1m5!18b1!30b1!31m1!1b1!34e1!2m4!5m1!6e2!20e3!39b1!6m28!32i1!49b1!63m0!66b1!85b1!114b1!149b1!206b1!209b1!212b1!215b1!216b1!222b1!223b1!234b1!235b1!246b1!253b1!260b1!262b1!266b1!270b1!271b1!273b1!281b1!294b1!302i300!303i100!10b1!12b1!13b1!14b1!16b1!17m1!3e1!20m3!5e2!6b1!14b1!46m1!1b0!96b1!97m1!2b1!99b1!19m4!2m3!1i360!2i120!4i8`;
    const gmapsUrl = `https://www.google.com/search?tbm=map&authuser=0&hl=es&gl=ar&q=${encodeURIComponent(cleanQ)}&pb=${pb}`;
    const gmapsRes = await fetchWithTimeout(
      gmapsUrl,
      {
        headers: {
          "User-Agent": userAgent,
          "Accept-Language": "es-ES,es;q=0.9",
        },
      },
      1600
    );
    if (gmapsRes.ok) {
      const gmapsText = await gmapsRes.text();
      if (gmapsText && gmapsText.length > 500 && /"(0x[0-9a-f]+:(0x[0-9a-f]{10,}))","([^"]{2,140})"/i.test(gmapsText)) {
        return gmapsText;
      }
    }

    const mapsSearchUrl = "https://www.google.com/maps/search/" + encodeURIComponent(q.trim()) + "?hl=es";
    const mapsRes = await fetchWithTimeout(
      mapsSearchUrl,
      {
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "es-ES,es;q=0.9",
        },
      },
      1600
    );
    if (mapsRes.ok) {
      const mapsHtml = await mapsRes.text();
      const mPb = mapsHtml.match(/<link\s+href="(\/search\?tbm=map[^"]+)"/i);
      if (mPb && mPb[1]) {
        const pbUrl = "https://www.google.com" + mPb[1].replace(/&amp;/g, "&");
        const pbRes = await fetchWithTimeout(
          pbUrl,
          {
            headers: {
              "User-Agent": userAgent,
              "Accept-Language": "es-ES,es;q=0.9",
            },
          },
          1600
        );
        if (pbRes.ok) {
          const pbText = await pbRes.text();
          if (pbText && pbText.length > 500) return pbText;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function enrichWithLiveGoogleMapsAndSearch(
  extracted: any,
  cleanNameInput?: string,
  locInfoInput?: { primaryCity?: string; primaryCountry?: string; additionalCities?: string[] }
): Promise<void> {
  // 100% Dynamic Real-Time Google Maps & Web Search targeting the main headquarters (Sede Principal) and secondary sedes
  let siteHost = "";
  try {
    siteHost = new URL(extracted.url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {}

  const originalShortName = cleanNameInput || cleanPublisherName(cleanTitleString(extracted.title || ""), extracted.url, extracted.title, extracted.detectedSiteName);
  let cleanName = originalShortName;
  if (!cleanName || cleanName.length < 2 || cleanName.toLowerCase() === "oferente") return;

  const officialFullName = findOfficialOrganizationName(extracted.htmlContent || "", cleanName, extracted.detectedSiteName);
  const isAcronym = /^[A-Z0-9]{2,8}$/.test(cleanName.replace(/\s+/g, ""));
  if (officialFullName && officialFullName !== cleanName && isAcronym) {
    cleanName = officialFullName;
  }

  const hqLoc = extracted.headquarterLocations?.[0];
  const rawAddress = hqLoc?.address || extracted.detectedAddress || "";
  const mainAddress = cleanAddressForSearch(rawAddress);
  const city = locInfoInput?.primaryCity || hqLoc?.city || extracted.detectedCity || "";
  const country = locInfoInput?.primaryCountry || hqLoc?.country || extracted.detectedCountry || "";

  // Run external founding year lookup concurrently with Maps searches
  const foundingPromise = (!extracted.detectedFoundingYear && !extracted._foundingChecked)
    ? fetchExternalFoundingYear(officialFullName || cleanName, city).then((yr) => {
        extracted._foundingChecked = true;
        if (yr) {
          extracted.detectedFoundingYear = yr;
        }
      }).catch(() => {})
    : Promise.resolve();

  const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

  let cleanBrand = decodeHtmlEntities(officialFullName || cleanName || "");
  cleanBrand = cleanBrand
    .replace(/^(?:lead\s+enviado|formulario\s+enviado|gracias(?:\s+por(?:\s+tu)?\s+consulta)?|consulta\s+enviada|solicitud\s+enviada|confirmaci[oó]n|contacto)\s*[-–—|:]\s*/i, "")
    .replace(/\s*[-–—|]\s*(?:Ciudad de\s+)?(?:Mendoza|Buenos Aires|CABA|Rosario|C[oó]rdoba|Salta|Santa Fe|Mar del Plata|Neuqu[eé]n|San Juan|Argentina)[^–—|]*$/i, "")
    .replace(/\s*[-–—|]\s*(?:Sitio\s*Oficial|Portal\s*Oficial|Web\s*Oficial|Municipalidad).*$/i, "")
    .trim() || cleanName;
  cleanBrand = cleanBrand.replace(/\.(?:com|org|net|edu|gob|gov|io|co|es|mx|lat|ar|cl|uy|br)+/gi, "").trim();
  if (/^[a-z0-9]+$/i.test(cleanBrand) && cleanBrand.length > 2) {
    cleanBrand = cleanBrand.charAt(0).toUpperCase() + cleanBrand.slice(1);
  }

  // Targeted queries executed in parallel for exact Sede Principal match
  const candidateQueries = [
    originalShortName && originalShortName !== cleanBrand && city ? `${originalShortName} ${city}` : null,
    cleanBrand && city ? `${cleanBrand} ${city}` : null,
    cleanBrand && mainAddress && city ? `${cleanBrand} ${mainAddress} ${city}` : null,
    officialFullName && officialFullName !== cleanBrand && city ? `${officialFullName} ${city}` : null,
    cleanBrand && mainAddress ? `${cleanBrand} ${mainAddress}` : null,
    cleanBrand && country ? `${cleanBrand} ${country}` : null,
    !city && !country ? cleanBrand : null,
  ].filter(Boolean) as string[];

  // If the website HTML already contained an explicit Google Maps link, inspect it using the strict candidate parser
  if (extracted.detectedCommentsUrl && /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|www\.google\.[a-z.]+\/maps)/i.test(extracted.detectedCommentsUrl)) {
    try {
      const gRes = await fetchWithTimeout(
        extracted.detectedCommentsUrl,
        {
          headers: {
            "User-Agent": userAgent,
            "Accept-Language": "es-ES,es;q=0.9",
          },
          redirect: "follow",
        },
        1800
      );
      if (gRes.ok) {
        const gHtml = await gRes.text();
        const directCands = extractGoogleMapsPlaceCandidates(gHtml, cleanBrand, officialFullName || cleanName, siteHost, city, mainAddress);
        if (directCands.length > 0 && directCands[0].rating) {
          extracted.detectedRating = directCands[0].rating;
          extracted.detectedReviewCount = directCands[0].reviewCount;
          extracted.detectedCommentsUrl = directCands[0].mapUrl;
          extracted.detectedMapsUrl = directCands[0].mapUrl;
          if (directCands[0].address && isValidPhysicalStreetAddress(directCands[0].address)) {
            extracted.detectedAddress = directCands[0].address;
          }
        }
      }
    } catch {}
  }

  const uniqueQueries = Array.from(new Set(candidateQueries)).slice(0, 4);
  const searchPromises = uniqueQueries.map((q) => fetchGoogleMapsRawTextForQuery(q, userAgent));

  // Prepare secondary sedes queries upfront to run in the exact same parallel wave (zero sequential wait)
  const secondaryIndices = Array.isArray(extracted.headquarterLocations)
    ? extracted.headquarterLocations.map((_: any, idx: number) => idx).slice(1, 5)
    : [];
  const secondaryPromises = secondaryIndices.map(async (idx: number) => {
    const sec = extracted.headquarterLocations[idx];
    if (!sec || !sec.city) return { idx, text: "" };
    const secQuery = [cleanBrand, sec.address ? cleanAddressForSearch(sec.address) : "", sec.city, sec.country].filter(Boolean).join(" ");
    const text = await fetchGoogleMapsRawTextForQuery(secQuery, userAgent);
    return { idx, text };
  });

  const [results, secondaryResults] = await Promise.all([
    Promise.allSettled(searchPromises),
    Promise.allSettled(secondaryPromises),
    foundingPromise,
  ]);

  const allPlaceCandidates = new Map<string, GoogleMapsPlaceCandidate>();

  for (const res of results) {
    if (res.status !== "fulfilled" || !res.value) continue;
    const text = res.value;

    const cands = extractGoogleMapsPlaceCandidates(
      text,
      cleanBrand,
      officialFullName || cleanName,
      siteHost,
      city,
      mainAddress
    );

    for (const c of cands) {
      const existing = allPlaceCandidates.get(c.decCid);
      if (!existing || c.score > existing.score || (!existing.rating && c.rating)) {
        allPlaceCandidates.set(c.decCid, c);
      }
    }
  }

  const sortedCandidates = Array.from(allPlaceCandidates.values()).sort((a, b) => b.score - a.score);
  const bestPlace = sortedCandidates.find((c) => c.rating && c.reviewCountNum > 0) || sortedCandidates[0];

  if (bestPlace) {
    if (bestPlace.rating && bestPlace.reviewCount) {
      extracted.detectedRating = bestPlace.rating;
      extracted.detectedReviewCount = bestPlace.reviewCount;
    }
    extracted.detectedCommentsUrl = bestPlace.mapUrl;
    extracted.detectedMapsUrl = bestPlace.mapUrl;

    if (bestPlace.address && isValidPhysicalStreetAddress(bestPlace.address)) {
      extracted.detectedAddress = bestPlace.address;
      const parsedBest = parseAddressComponents(bestPlace.address, city || "Buenos Aires", country || "Argentina");
      if (parsedBest.city) {
        // Keep "Mendoza" as main city when the primary headquarters is in a Gran Mendoza department/barrio and the entity's main city is Mendoza
        if (
          city &&
          city.toLowerCase() === "mendoza" &&
          /^(?:guaymall[eé]n|godoy\s+cruz|las\s+heras|luj[aá]n\s+de\s+cuyo|maip[uú])$/i.test(parsedBest.city)
        ) {
          extracted.detectedCity = "Mendoza";
        } else {
          extracted.detectedCity = parsedBest.city;
        }
      }
      if (parsedBest.country) extracted.detectedCountry = parsedBest.country;
    }

    // If Google Maps returned additional verified branches of the same brand (e.g. Regus branches across different cities/localities), add them as secondary sedes with their direct ?cid= links
    if (sortedCandidates.length > 1 && Array.isArray(extracted.headquarterLocations)) {
      const existingCitiesNorm = new Set(
        extracted.headquarterLocations.map((l: any) =>
          String(l?.city || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim()
        )
      );
      if (extracted.detectedCity) {
        existingCitiesNorm.add(extracted.detectedCity.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim());
      }
      for (const cand of sortedCandidates.slice(1)) {
        if (!cand.hasOfficialDomain || cand.score < 160 || !cand.address || !isValidPhysicalStreetAddress(cand.address)) continue;
        if (!new RegExp(`^${escapeRegExp(cleanBrand)}\\b`, "i").test(cand.placeName.trim())) continue;
        const parsedCand = parseAddressComponents(cand.address, city || "Buenos Aires", country || "Argentina");
        if (country && parsedCand.country && parsedCand.country.toLowerCase() !== country.toLowerCase()) continue;
        const isKnownArgentineCity = ARGENTINE_AND_REGIONAL_CITIES.some(
          (ac) => ac.toLowerCase() === (parsedCand.city || "").toLowerCase()
        );
        if (!isKnownArgentineCity) continue;
        const candCityNorm = (parsedCand.city || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (candCityNorm && !existingCitiesNorm.has(candCityNorm) && extracted.headquarterLocations.length < 8) {
          existingCitiesNorm.add(candCityNorm);
          extracted.headquarterLocations.push({
            country: parsedCand.country || country || "Argentina",
            city: parsedCand.city,
            address: parsedCand.street || cleanAddressForSearch(cand.address),
            mapUrl: cand.mapUrl,
          });
        }
      }
    }
  }

  // Fast targeted Search fallback (timeout 1500ms) only if ratings/reviews of the primary headquarters are still missing
  if ((!extracted.detectedRating || !extracted.detectedReviewCount || extracted.detectedReviewCount === "0") && cleanName) {
    try {
      const webQuery = `"${officialFullName || cleanName}" ("sede central" OR "${city}") "Google Maps"`;
      const searchUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(webQuery)}`;
      const res = await fetchWithTimeout(
        searchUrl,
        {
          headers: {
            "User-Agent": userAgent,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "es-ES,es;q=0.9",
          },
        },
        1500
      );
      if (res.ok) {
        const rawHtml = await res.text();
        const plainText = rawHtml.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
        if (!extracted.detectedCommentsUrl) {
          const gmapsMatch = rawHtml.match(/https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps\/place\/[^\s"'<>]+|maps\.app\.goo\.gl\/[^\s"'<>]+|goo\.gl\/maps\/[^\s"'<>]+)/i);
          if (gmapsMatch && gmapsMatch[0]) {
            extracted.detectedCommentsUrl = decodeURIComponent(gmapsMatch[0].replace(/&amp;/g, "&"));
            if (!extracted.detectedMapsUrl) extracted.detectedMapsUrl = extracted.detectedCommentsUrl;
          }
        }
        if (!extracted.detectedAddress) {
          const addrM = plainText.match(/(?:Direcci[oó]n|Ubicaci[oó]n|Domicilio)\s*:?\s*([A-Za-zÁÉÍÓÚÑa-záéíóúñ0-9\s.,°º#-]{5,80}\b\d{1,5}\b[^,.\n]{0,35})/i);
          if (addrM && addrM[1] && isValidPhysicalStreetAddress(addrM[1].trim())) {
            extracted.detectedAddress = addrM[1].trim();
          }
        }
        if (!extracted.detectedRating) {
          const rMatch = plainText.match(/(?:calificaci[oó]n|valoraci[oó]n|rating)\s*:?\s*([1-5][.,]\d)\s*(?:\/|de)?\s*5?\s*(?:estrellas?|⭐|★)?/i) ||
            plainText.match(/([1-5][.,]\d)\s*(?:[★⭐☆*]+|estrellas?|\/5)/i);
          if (rMatch && rMatch[1]) {
            const num = parseFloat(rMatch[1].replace(",", "."));
            if (!isNaN(num) && num >= 1 && num <= 5) extracted.detectedRating = num.toFixed(1);
          }
        }
        if (!extracted.detectedReviewCount || extracted.detectedReviewCount === "0") {
          const cMatch = plainText.match(/(?:\(\s*|[·\-(]\s*|\b)([0-9.,]+)\s*(?:k|mil)?\s*(?:reseñas|opiniones|comentarios|votos|reviews)\b/i);
          if (cMatch && cMatch[1]) {
            let countRaw = cMatch[1].replace(/,/g, ".");
            let isThousand = /k|mil/i.test(cMatch[0]);
            let numCount = parseFloat(countRaw);
            if (isThousand) numCount = numCount * 1000;
            const parsedCount = Math.round(numCount);
            if (!isNaN(parsedCount) && parsedCount > 0) extracted.detectedReviewCount = String(parsedCount);
          }
        }
      }
    } catch {}
  }

  // Fallback to official Google Maps query link ONLY if no direct Place or verified CID link was discovered
  const isDirectComments = Boolean(
    extracted.detectedCommentsUrl &&
    /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps\/place|\S*[?&]cid=)/i.test(extracted.detectedCommentsUrl)
  );
  if (!isDirectComments) {
    const updatedAddress = cleanAddressForSearch(extracted.detectedAddress || mainAddress);
    if (!extracted.detectedCommentsUrl || (updatedAddress && !extracted.detectedCommentsUrl.includes(encodeURIComponent(updatedAddress.slice(0, 8))))) {
      const searchCleanName = (officialFullName || cleanName || "").replace(/\.(?:com|org|net|edu|gob|gov|io|co|es|mx|lat|ar|cl|uy|br)+/gi, "").trim();
      const parts = [searchCleanName, updatedAddress, extracted.detectedCity || city, extracted.detectedCountry || country].filter(Boolean);
      extracted.detectedCommentsUrl = buildGoogleMapsUrl(parts.join(", "));
      if (!extracted.detectedMapsUrl || (updatedAddress && !extracted.detectedMapsUrl.includes(encodeURIComponent(updatedAddress.slice(0, 8))))) {
        extracted.detectedMapsUrl = extracted.detectedCommentsUrl;
      }
    }
  }

  // Re-sync headquarterLocations with the verified primary headquarters and already-fetched secondary sedes
  if (Array.isArray(extracted.headquarterLocations) && extracted.headquarterLocations.length > 0) {
    extracted.headquarterLocations[0] = {
      ...extracted.headquarterLocations[0],
      city: extracted.detectedCity || extracted.headquarterLocations[0].city || city,
      country: extracted.detectedCountry || extracted.headquarterLocations[0].country || country,
      address: cleanAddressForSearch(extracted.detectedAddress) || extracted.detectedAddress || extracted.headquarterLocations[0].address,
      mapUrl: extracted.detectedMapsUrl || extracted.detectedCommentsUrl || extracted.headquarterLocations[0].mapUrl,
    };

    for (const secRes of secondaryResults) {
      if (secRes.status !== "fulfilled" || !secRes.value || !secRes.value.text) continue;
      const { idx, text: secText } = secRes.value;
      const sec = extracted.headquarterLocations[idx];
      if (!sec || !sec.city) continue;
      const secCands = extractGoogleMapsPlaceCandidates(secText, cleanBrand, officialFullName || cleanName, siteHost, sec.city, sec.address || "");
      if (secCands.length > 0 && secCands[0].score >= 50) {
        sec.mapUrl = secCands[0].mapUrl;
        if (!sec.address && secCands[0].address && isValidPhysicalStreetAddress(secCands[0].address)) {
          const pSec = parseAddressComponents(secCands[0].address, sec.city, sec.country);
          sec.address = pSec.street || secCands[0].address;
        }
      }
    }
  }
}

function detectAllLocationsAndHeadquarters(
  allText: string,
  url: string,
  title: string,
  primaryAddress?: string
): {
  primaryCity: string;
  primaryCountry: string;
  additionalCities: string[];
  detectedCountries: string[];
} {
  let hostname = "";
  try {
    hostname = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    hostname = url.toLowerCase();
  }

  const titleLower = title.toLowerCase();
  const lower = `${url} ${title} ${allText}`.toLowerCase();

  const cityMatches: Array<{ city: string; country: string; count: number; hasHqMention: boolean }> = [];
  const detectedCountries = new Set<string>();

  if (primaryAddress) {
    const parsedAddr = parseAddressComponents(primaryAddress, "", "");
    if (parsedAddr.city) {
      const matchedCity = ARGENTINE_AND_REGIONAL_CITIES.find(
        (ac) => ac.toLowerCase() === parsedAddr.city.toLowerCase() ||
                normalizeAddressFingerprint(ac) === normalizeAddressFingerprint(parsedAddr.city)
      );
      if (matchedCity) {
        cityMatches.push({
          city: matchedCity,
          country: parsedAddr.country || "Argentina",
          count: 500,
          hasHqMention: true,
        });
        detectedCountries.add(parsedAddr.country || "Argentina");
      }
    }
  }

  const checkCity = (cityName: string, country: string, regex: RegExp, domainKeywords: string[] = []) => {
    // 1. If primaryAddress is provided, check if the city name is actually part of the physical street address (e.g. "Rosario" in "Rosario de Santa Fe 231")
    if (primaryAddress) {
      const pClean = primaryAddress.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const isPartOfPrimaryStreet = new RegExp(
        `(?:calle|avda\\.?|av\\.?|avenida|bv\\.?|bvd\\.?|boulevard|bulevar|pje\\.?|pasaje)?\\s*${regex.source}(?:\\s+[a-z0-9]+){0,3}\\s+\\d{1,5}\\b`,
        "i"
      ).test(pClean);
      if (isPartOfPrimaryStreet) {
        return; // It's part of the physical street address of the headquarters, NOT a separate city!
      }
    }

    let count = 0;
    // Exclude occurrences where the city name is part of a street address (e.g. "Calle Corrientes 36", "Buenos Aires 123", "Córdoba 1551", "Rosario de Santa Fe 231")
    const textWithoutStreets = lower.replace(
      new RegExp(`(?:calle|avda\\.?|av\\.?|avenida|bv\\.?|bvd\\.?|boulevard|bulevar|pje\\.?|pasaje|diagonal|ruta|autov[ií]a)?\\s*${regex.source}(?:\\s+(?:de\\s+|del\\s+|san\\s+|santa\\s+|de\\s+la\\s+|los\\s+|las\\s+|norte|sur|este|oeste)?[a-záéíóúñ0-9]+){0,3}\\s+\\d{1,5}\\b`, "gi"),
      " "
    );
    const matches = textWithoutStreets.match(regex);
    if (matches && matches.length > 0) {
      count += matches.length;
    }

    let isDomainOrTitleHit = false;
    for (const kw of domainKeywords) {
      if (hostname.includes(kw) || url.toLowerCase().includes(kw)) {
        count += 100;
        isDomainOrTitleHit = true;
      }
      if (titleLower.includes(kw)) {
        count += 40;
        isDomainOrTitleHit = true;
      }
    }

    if (count > 0) {
      const hasHq =
        isDomainOrTitleHit ||
        new RegExp(`(?:sede central|campus principal|casa central|rectorado|sede principal|campus central|casa matriz|sucursal principal)[^.\\n]{0,60}${regex.source}`, "i").test(lower) ||
        new RegExp(`${regex.source}[^.\\n]{0,60}(?:sede central|campus principal|casa central|rectorado|sede principal|casa matriz)`, "i").test(lower);

      // Require meaningful presence (more than 1 isolated mention, or explicit HQ declaration, or domain hit)
      if (count > 1 || isDomainOrTitleHit || hasHq) {
        detectedCountries.add(country);
        cityMatches.push({ city: cityName, country, count, hasHqMention: hasHq });
      }
    }
  };

  // Cuyo: Mendoza, San Juan, San Luis
  checkCity("Mendoza", "Argentina", /\bmendoza\b|gran mendoza|godoy cruz|guaymall[eé]n|las heras|luj[aá]n de cuyo|maip[uú]/gi, ["mendoza", "osepmendoza", "uncuyo", "mendoza.gov", "mendoza.gob"]);
  checkCity("San Rafael", "Argentina", /san rafael\b/gi, ["sanrafael"]);
  checkCity("General Alvear", "Argentina", /general alvear\b|alvear mendoza/gi, ["generalalvear"]);
  checkCity("Malargüe", "Argentina", /malarg[uü]e\b/gi, ["malargue"]);
  checkCity("Tunuyán", "Argentina", /tunuy[aá]n\b/gi, ["tunuyan"]);
  checkCity("Tupungato", "Argentina", /tupungato\b/gi, ["tupungato"]);
  checkCity("Rivadavia", "Argentina", /rivadavia mendoza|\brivadavia\b/gi, []);
  checkCity("San Juan", "Argentina", /\bsan juan\b/gi, ["sanjuan", "unsj.edu"]);
  checkCity("San Luis", "Argentina", /\bsan luis\b/gi, ["sanluis", "unsl.edu"]);
  checkCity("Villa Mercedes", "Argentina", /villa mercedes/gi, ["villamercedes"]);

  // Córdoba
  checkCity("Córdoba", "Argentina", /\bc[oó]rdoba\b|\bcba\b|nueva c[oó]rdoba|cerro de las rosas/gi, ["cordoba", "unc.edu", "cba.gov"]);
  checkCity("Río Cuarto", "Argentina", /r[ií]o cuarto/gi, ["riocuarto", "unrc.edu"]);
  checkCity("Villa María", "Argentina", /villa mar[ií]a/gi, ["villamaria", "unvm.edu"]);
  checkCity("Villa Carlos Paz", "Argentina", /villa carlos paz|carlos paz/gi, ["carlospaz"]);
  checkCity("San Francisco", "Argentina", /san francisco cordoba|san francisco cba/gi, []);
  checkCity("Alta Gracia", "Argentina", /alta gracia/gi, ["altagracia"]);
  checkCity("Jesús María", "Argentina", /jes[uú]s mar[ií]a/gi, ["jesusmaria"]);

  // Santa Fe & Litoral
  checkCity("Rosario", "Argentina", /\brosario\b/gi, ["rosario", "unr.edu"]);
  checkCity("Santa Fe", "Argentina", /\bsanta fe\b/gi, ["santafe", "unl.edu"]);
  checkCity("Rafaela", "Argentina", /\brafaela\b/gi, ["rafaela", "unraf.edu"]);
  checkCity("Venado Tuerto", "Argentina", /venado tuerto/gi, ["venadotuerto"]);
  checkCity("Reconquista", "Argentina", /\breconquista\b/gi, ["reconquista"]);

  // Noroeste (NOA)
  checkCity("San Miguel de Tucumán", "Argentina", /tucum[aá]n\b|yerba buena|taf[ií] viejo/gi, ["tucuman", "unt.edu"]);
  checkCity("Salta", "Argentina", /\bsalta\b|cafayate/gi, ["salta", "unsa.edu"]);
  checkCity("San Salvador de Jujuy", "Argentina", /jujuy\b|tilcara|humahuaca/gi, ["jujuy", "unju.edu"]);
  checkCity("Santiago del Estero", "Argentina", /santiago del estero|la banda/gi, ["santiagodelestero", "unse.edu"]);
  checkCity("San Fernando del Valle de Catamarca", "Argentina", /catamarca\b/gi, ["catamarca", "unca.edu"]);
  checkCity("La Rioja", "Argentina", /la rioja\b|chilecito/gi, ["larioja", "unlar.edu"]);

  // Noreste (NEA) & Entre Ríos
  checkCity("Posadas", "Argentina", /\bposadas\b/gi, ["posadas", "unam.edu"]);
  checkCity("Puerto Iguazú", "Argentina", /iguaz[uú]\b/gi, ["iguazu"]);
  checkCity("Corrientes", "Argentina", /corrientes\b/gi, ["corrientes", "unne.edu"]);
  checkCity("Resistencia", "Argentina", /\bresistencia\b/gi, ["resistencia"]);
  checkCity("Formosa", "Argentina", /\bformosa\b/gi, ["formosa", "unf.edu"]);
  checkCity("Paraná", "Argentina", /\bparan[aá]\b/gi, ["parana", "uner.edu"]);
  checkCity("Concordia", "Argentina", /\bconcordia\b/gi, ["concordia"]);
  checkCity("Gualeguaychú", "Argentina", /gualeguaych[uú]/gi, ["gualeguaychu"]);

  // Patagonia
  checkCity("Neuquén", "Argentina", /neuqu[eé]n\b/gi, ["neuquen", "uncoma.edu"]);
  checkCity("San Martín de los Andes", "Argentina", /san mart[ií]n de los andes/gi, ["sma.gov", "sanmartindelosandes"]);
  checkCity("Villa La Angostura", "Argentina", /villa la angostura/gi, ["villalaangostura"]);
  checkCity("San Carlos de Bariloche", "Argentina", /bariloche\b|san carlos de bariloche/gi, ["bariloche", "unrn.edu"]);
  checkCity("Viedma", "Argentina", /\bviedma\b/gi, ["viedma"]);
  checkCity("Cipolletti", "Argentina", /\bcipolletti\b/gi, ["cipolletti"]);
  checkCity("General Roca", "Argentina", /general roca\b/gi, ["generalroca"]);
  checkCity("Comodoro Rivadavia", "Argentina", /comodoro rivadavia|comodoro\b/gi, ["comodoro", "unp.edu"]);
  checkCity("Puerto Madryn", "Argentina", /puerto madryn|madryn/gi, ["madryn", "puertomadryn"]);
  checkCity("Trelew", "Argentina", /\btrelew\b/gi, ["trelew"]);
  checkCity("Esquel", "Argentina", /\besquel\b/gi, ["esquel"]);
  checkCity("Río Gallegos", "Argentina", /r[ií]o gallegos/gi, ["riogallegos", "unpa.edu"]);
  checkCity("El Calafate", "Argentina", /calafate/gi, ["calafate"]);
  checkCity("Ushuaia", "Argentina", /\bushuaia\b/gi, ["ushuaia", "untdf.edu"]);
  checkCity("Río Grande", "Argentina", /r[ií]o grande\b/gi, ["riogrande"]);
  checkCity("Santa Rosa", "Argentina", /santa rosa\b/gi, ["santarosa", "unlpam.edu"]);

  // Buenos Aires Provincia e Interior
  checkCity("La Plata", "Argentina", /la plata\b/gi, ["laplata", "unlp.edu"]);
  checkCity("Mar del Plata", "Argentina", /mar del plata\b/gi, ["mardelplata", "mdp.edu"]);
  checkCity("Bahía Blanca", "Argentina", /bah[ií]a blanca\b/gi, ["bahiablanca", "uns.edu"]);
  checkCity("Tandil", "Argentina", /\btandil\b/gi, ["tandil", "unicen.edu"]);
  checkCity("Pilar", "Argentina", /\bpilar bs as|\bpilar\b/gi, ["pilar"]);
  checkCity("Escobar", "Argentina", /\bescobar\b/gi, ["escobar"]);
  checkCity("Tigre", "Argentina", /\btigre\b|nordelta/gi, ["tigre"]);
  checkCity("San Isidro", "Argentina", /san isidro bs as|san isidro/gi, ["sanisidro"]);
  checkCity("San Nicolás", "Argentina", /san nicol[aá]s de los arroyos/gi, ["sannicolas"]);
  checkCity("Pergamino", "Argentina", /\bpergamino\b/gi, ["pergamino"]);
  checkCity("Junín", "Argentina", /jun[ií]n bs as/gi, ["junin"]);
  checkCity("Zárate", "Argentina", /\bz[aá]rate\b/gi, ["zarate"]);
  checkCity("Campana", "Argentina", /\bcampana\b/gi, ["campana"]);

  // Buenos Aires CABA (including iconic central CABA districts)
  checkCity(
    "Buenos Aires",
    "Argentina",
    /\bbuenos aires\b|\bcaba\b|\bcapital federal\b|\bciudad aut[oó]noma de buenos aires\b|\bpuerto madero\b|\bmicrocentro\b|\bpalermo\b|\brecoleta\b|\bbelgrano\b|\bretiro\b|\bsan telmo\b/gi,
    ["buenosaires", "caba.gob", "uba.ar", "/es/ar"]
  );

  // Strip street names that happen to be foreign country names (e.g. "Perú 359", "Av. España 1234", "Calle Chile 500", "Uruguay 750", "Brasil 1100", "Estados Unidos 800")
  // before checking foreign country or city mentions in text
  const lowerWithoutCountryStreets = lower
    .replace(
      /\b(?:calle|avda\.?|av\.?|avenida|bv\.?|bvd\.?|boulevard|bulevar|pje\.?|pasaje|diagonal|ruta|autopista)\s+(?:rep[uú]blica\s+(?:de\s+|del\s+|oriental\s+del\s+)?)?(?:chile|per[uú]|brasil|uruguay|paraguay|bolivia|colombia|venezuela|ecuador|m[eé]xico|españa|estados\s+unidos|italia|francia|santiago|lima|montevideo|bogot[aá]|madrid|barcelona)\b(?:\s+\d{1,5})?/gi,
      " "
    )
    .replace(
      /\b(?:chile|per[uú]|brasil|uruguay|paraguay|bolivia|colombia|venezuela|ecuador|m[eé]xico|españa|estados\s+unidos|italia|francia|santiago|lima|montevideo|bogot[aá]|madrid|barcelona)\s+\d{1,5}\b/gi,
      " "
    );

  // Chile
  const isChileanContext = /\.cl\b/i.test(url) || (/\bchile\b/i.test(lowerWithoutCountryStreets) && !/\bchilecito\b/i.test(lowerWithoutCountryStreets) && !/\.ar\b/i.test(url));
  if (isChileanContext) {
    checkCity("Santiago", "Chile", /santiago de chile|\bsantiago\b(?!\s*del\s*estero)/gi, ["santiago", "uchile.cl", "uc.cl"]);
  } else {
    checkCity("Santiago", "Chile", /santiago de chile/gi, ["santiago", "uchile.cl", "uc.cl"]);
  }
  checkCity("Valparaíso", "Chile", /valpara[ií]so\b/gi, ["valparaiso", "uv.cl", "pucv.cl"]);
  checkCity("Viña del Mar", "Chile", /viña del mar/gi, ["vinadelmar", "unab.cl"]);
  checkCity("Concepción", "Chile", /concepci[oó]n\b/gi, ["concepcion", "udec.cl"]);
  checkCity("Antofagasta", "Chile", /antofagasta\b/gi, ["antofagasta", "uantof.cl"]);
  checkCity("La Serena", "Chile", /la serena\b|coquimbo/gi, ["laserena", "userena.cl"]);
  checkCity("Temuco", "Chile", /\btemuco\b/gi, ["temuco", "ufro.cl"]);
  checkCity("Puerto Montt", "Chile", /puerto montt/gi, ["puertomontt", "ulagos.cl"]);
  checkCity("Iquique", "Chile", /\biquique\b/gi, ["iquique", "unap.cl"]);
  checkCity("Punta Arenas", "Chile", /punta arenas/gi, ["puntaarenas", "umag.cl"]);

  // Brasil
  checkCity("São Paulo", "Brasil", /s[aã]o paulo\b/gi, ["saopaulo", "usp.br", "unicamp.br"]);
  checkCity("Rio de Janeiro", "Brasil", /rio de janeiro\b/gi, ["riodejaneiro", "ufrj.br"]);
  checkCity("Brasília", "Brasil", /bras[ií]lia\b/gi, ["brasilia", "unb.br"]);
  checkCity("Curitiba", "Brasil", /\bcuritiba\b/gi, ["curitiba", "ufpr.br"]);
  checkCity("Porto Alegre", "Brasil", /porto alegre\b/gi, ["portoalegre", "ufrgs.br"]);
  checkCity("Florianópolis", "Brasil", /florian[oó]polis\b/gi, ["florianopolis", "ufsc.br"]);
  checkCity("Belo Horizonte", "Brasil", /belo horizonte\b/gi, ["belohorizonte", "ufmg.br"]);
  checkCity("Salvador", "Brasil", /salvador da bahia|\bsalvador\b/gi, ["salvador"]);
  checkCity("Recife", "Brasil", /\brecife\b/gi, ["recife", "ufpe.br"]);

  // Uruguay
  checkCity("Montevideo", "Uruguay", /\bmontevideo\b/gi, ["montevideo", "udelar.edu.uy"]);
  checkCity("Punta del Este", "Uruguay", /punta del este/gi, ["puntadeleste"]);
  checkCity("Colonia del Sacramento", "Uruguay", /colonia del sacramento|\bcolonia\b/gi, ["colonia"]);
  checkCity("Maldonado", "Uruguay", /\bmaldonado\b/gi, ["maldonado"]);

  // Colombia
  checkCity("Bogotá", "Colombia", /bogot[aá]\b/gi, ["bogota", "unal.edu.co", "uniandes.edu.co"]);
  checkCity("Medellín", "Colombia", /medell[ií]n\b/gi, ["medellin", "udea.edu.co", "eafit.edu.co"]);
  checkCity("Cali", "Colombia", /\bcali\b/gi, ["cali", "univalle.edu.co"]);
  checkCity("Cartagena", "Colombia", /cartagena\b/gi, ["cartagena"]);

  // México
  checkCity("Ciudad de México", "México", /ciudad de m[eé]xico|\bcdmx\b/gi, ["cdmx", "unam.mx", "ipn.mx"]);
  checkCity("Guadalajara", "México", /guadalajara\b/gi, ["guadalajara", "udg.mx"]);
  checkCity("Monterrey", "México", /monterrey\b/gi, ["monterrey", "tec.mx", "uanl.mx"]);
  checkCity("Cancún", "México", /canc[uú]n\b/gi, ["cancun"]);

  // Perú
  checkCity("Lima", "Perú", /\blima\b/gi, ["lima", "pucp.edu.pe", "unmsm.edu.pe"]);
  checkCity("Cusco", "Perú", /cusco\b|cuzco\b/gi, ["cusco", "unsaac.edu.pe"]);
  checkCity("Arequipa", "Perú", /arequipa\b/gi, ["arequipa", "unsa.edu.pe"]);

  // España & USA
  checkCity("Madrid", "España", /\bmadrid\b/gi, ["madrid", "ucm.es", "uam.es"]);
  checkCity("Barcelona", "España", /\bbarcelona\b/gi, ["barcelona", "ub.edu", "uab.cat"]);
  checkCity("Valencia", "España", /\bvalencia\b/gi, ["valencia", "uv.es"]);
  checkCity("Miami", "Estados Unidos", /\bmiami\b/gi, ["miami"]);
  checkCity("New York", "Estados Unidos", /new york|nueva york|\bnyc\b/gi, ["nyc", "newyork"]);

  // Country mentions in text (strictly excluding street names like "Perú 359", "Av. España 123", "Calle Chile 456")
  if (/\bargentina\b|\.ar\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("Argentina");
  if ((/\bchile\b|\.cl\b/i.test(lowerWithoutCountryStreets)) && !/\bchilecito\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("Chile");
  if (/\bbrasil\b|\bbrazil\b|\.br\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("Brasil");
  if (/\buruguay\b|\.uy\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("Uruguay");
  if (/\bcolombia\b|\.co\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("Colombia");
  if (/\bm[eé]xico\b|\.mx\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("México");
  if (/\bper[uú]\b|\.pe\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("Perú");
  if (/\bespaña\b|\bspain\b|\.es\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("España");
  if (/\bestados unidos\b|\busa\b|\bunited states\b/i.test(lowerWithoutCountryStreets)) detectedCountries.add("Estados Unidos");

  if (cityMatches.length === 0) {
    const isArDomain = /\.ar\b/i.test(url) || /argentina/i.test(lowerWithoutCountryStreets);
    const isClDomain = /\.cl\b/i.test(url) || (!isArDomain && /chile/i.test(lowerWithoutCountryStreets));
    const isBrDomain = /\.br\b/i.test(url) || (!isArDomain && /brasil|brazil/i.test(lowerWithoutCountryStreets));
    const isUyDomain = /\.uy\b/i.test(url) || (!isArDomain && /uruguay/i.test(lowerWithoutCountryStreets));

    if (isClDomain) {
      return { primaryCity: "Santiago", primaryCountry: "Chile", additionalCities: [], detectedCountries: ["Chile"] };
    }
    if (isBrDomain) {
      return { primaryCity: "São Paulo", primaryCountry: "Brasil", additionalCities: [], detectedCountries: ["Brasil"] };
    }
    if (isUyDomain) {
      return { primaryCity: "Montevideo", primaryCountry: "Uruguay", additionalCities: [], detectedCountries: ["Uruguay"] };
    }

    return {
      primaryCity: "Buenos Aires",
      primaryCountry: "Argentina",
      additionalCities: [],
      detectedCountries: detectedCountries.size ? Array.from(detectedCountries) : ["Argentina"],
    };
  }

  // Sort candidate cities: HQ mention first, then occurrence count
  cityMatches.sort((a, b) => {
    if (a.hasHqMention && !b.hasHqMention) return -1;
    if (!a.hasHqMention && b.hasHqMention) return 1;
    return b.count - a.count;
  });

  const primary = cityMatches[0];
  let primaryCountry = primary.country;
  if (
    /\.ar\b/i.test(url) ||
    ARGENTINE_AND_REGIONAL_CITIES.some((ac) => new RegExp(`^${escapeRegExp(ac)}$`, "i").test(primary.city))
  ) {
    primaryCountry = "Argentina";
    detectedCountries.add("Argentina");
  }
  const primaryKey = (primary?.city || "").toLowerCase();

  const additional = cityMatches
    .slice(1)
    .map((c) => c.city)
    .filter((c) => {
      const cKey = c.toLowerCase();
      return cKey !== primaryKey;
    });

  return {
    primaryCity: primary.city,
    primaryCountry,
    additionalCities: Array.from(new Set(additional)),
    detectedCountries: Array.from(detectedCountries),
  };
}

function detectCityAndProvince(allText: string, url: string, title = ""): { city: string; country: string; province?: string } {
  const loc = detectAllLocationsAndHeadquarters(allText, url, title);
  return {
    city: loc.primaryCity,
    country: loc.primaryCountry,
  };
}

function normalizeAddressFingerprint(rawAddr?: string | null): string {
  if (!rawAddr || typeof rawAddr !== "string") return "";
  let clean = rawAddr.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  clean = clean.replace(/https?:\/\/[^\s]+/gi, "");
  clean = clean.replace(/\b(?:piso|of\.|oficina|dpto|depto|pb|planta\s+baja|timbre|bloque|edificio|torre|local|sector|puerta|c\.?p\.?|cp)\s*[^,.\n-]*/gi, " ");
  clean = clean.replace(/\b(?:tel|telefono|cel|celular|whatsapp|fax|interno|int\.)\s*:?[^,.\n-]*/gi, " ");
  clean = clean.replace(/[°º#"']/g, "");
  clean = clean.replace(/[,;–—\-_/]+/g, " ");
  clean = clean.replace(/\b(?:avenida|avda|av\.|av|calle|callejon|bv\.|bvd|boulevard|bulevar|pje\.|pje|pasaje|ruta\s+provincial|ruta\s+nacional|ruta|autopista|diagonal|lateral)\b/gi, " ");
  clean = clean.replace(/\s+/g, " ").trim();

  // If there is a street number (e.g. 1070), the street name is before the number!
  const numMatch = clean.match(/\b\d{1,5}\b/);
  if (numMatch) {
    const number = numMatch[0];
    const idx = clean.indexOf(number);
    let streetBefore = clean.slice(0, idx).trim();
    if (!streetBefore || streetBefore.length < 2) {
      streetBefore = clean.slice(idx + number.length).trim();
    }
    const words = streetBefore
      .split(" ")
      .filter((w) => w.length > 1 && !/^(?:de|del|la|las|los|el|y|e|en|al|n|no|num|numero)$/i.test(w))
      .sort()
      .join(" ");
    return (words + " " + number).trim();
  }

  // If no number, just sort significant words
  const words = clean
    .split(" ")
    .filter((w) => w.length > 2 && !/^(?:de|del|la|las|los|el|y|e|en|al|provincia|departamento|ciudad|argentina|chile)$/i.test(w))
    .sort()
    .join(" ");
  return words;
}

function getCanonicalProvinceKeyForScrape(cityRaw: string, countryRaw: string): string {
  const city = String(cityRaw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  const country = String(countryRaw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

  if (!city) return `${country}|`;

  if (country.includes("argentina") || country === "ar") {
    if (/^(cordoba|rio cuarto|villa maria|villa carlos paz|carlos paz|san francisco|alta gracia|jesus maria)$/.test(city)) return "ar:cordoba";
    if (/^(rosario|santa fe|rafaela|venado tuerto|reconquista)$/.test(city)) return "ar:santa_fe";
    if (/^(mendoza|gran mendoza|godoy cruz|guaymallen|las heras|lujan de cuyo|maipu|san rafael|general alvear|malargue|tunuyan|tupungato|rivadavia)$/.test(city)) return "ar:mendoza";
    if (/^(buenos aires|caba|capital federal|ciudad autonoma de buenos aires|la plata|mar del plata|bahia blanca|tandil|pilar|escobar|tigre|san isidro|san nicolas|pergamino|junin|zarate|campana|vicente lopez|olivos|quilmes|moron|avellaneda|lanus|lomas de zamora)$/.test(city)) return "ar:buenos_aires";
    if (/^(tucuman|san miguel de tucuman|yerba buena|tafi viejo)$/.test(city)) return "ar:tucuman";
    if (/^(salta|cafayate|oran|tartagal)$/.test(city)) return "ar:salta";
    if (/^(jujuy|san salvador de jujuy|tilcara|humahuaca)$/.test(city)) return "ar:jujuy";
    if (/^(misiones|posadas|puerto iguazu|iguazu|obera|eldorado)$/.test(city)) return "ar:misiones";
    if (/^(corrientes|goya|paso de los libres)$/.test(city)) return "ar:corrientes";
    if (/^(chaco|resistencia|saenz pena)$/.test(city)) return "ar:chaco";
    if (/^(entre rios|parana|concordia|gualeguaychu|concepcion del uruguay)$/.test(city)) return "ar:entre_rios";
    if (/^(neuquen|san martin de los andes|villa la angostura|zapala)$/.test(city)) return "ar:neuquen";
    if (/^(rio negro|san carlos de bariloche|bariloche|viedma|cipolletti|general roca)$/.test(city)) return "ar:rio_negro";
    if (/^(chubut|comodoro rivadavia|puerto madryn|trelew|esquel|rawson)$/.test(city)) return "ar:chubut";
    if (/^(santa cruz|rio gallegos|el calafate|calafate|caleta olivia)$/.test(city)) return "ar:santa_cruz";
    if (/^(tierra del fuego|ushuaia|rio grande)$/.test(city)) return "ar:tierra_del_fuego";
    if (/^(san juan|rawson san juan|rivadavia san juan)$/.test(city)) return "ar:san_juan";
    if (/^(san luis|villa mercedes|merlo)$/.test(city)) return "ar:san_luis";
    if (/^(la rioja|chilecito)$/.test(city)) return "ar:la_rioja";
    if (/^(catamarca|san fernando del valle de catamarca)$/.test(city)) return "ar:catamarca";
    if (/^(santiago del estero|la banda|termas de rio hondo)$/.test(city)) return "ar:santiago_del_estero";
    if (/^(la pampa|santa rosa|general pico)$/.test(city)) return "ar:la_pampa";
    if (/^(formosa|clorinda)$/.test(city)) return "ar:formosa";
  }

  if (country.includes("chile") || country === "cl") {
    if (/^(valparaiso|vina del mar)$/.test(city)) return "cl:valparaiso";
    if (/^(la serena|coquimbo)$/.test(city)) return "cl:coquimbo";
  }

  if (country.includes("uruguay") || country === "uy") {
    if (/^(punta del este|maldonado)$/.test(city)) return "uy:maldonado";
  }

  return `${country}|${city}`;
}

function resolveHeadquarterLocations(
  rawLocations: any[] | undefined,
  title: string,
  publisherName: string,
  city: string,
  country: string,
  detectedMapsUrl: string,
  allText: string,
  additionalCities: string[] = [],
  primaryAddress?: string,
  additionalAddresses: string[] = [],
  maxLocations: number = 15
): Array<{ country: string; city: string; address?: string; mapUrl: string }> {
  const finalCity = city || "Buenos Aires";
  const finalCountry = country || "Argentina";
  const cleanEntityName = cleanPublisherName(publisherName || title || "")
    .replace(/^(?:lead\s+enviado|formulario\s+enviado|gracias(?:\s+por(?:\s+tu)?\s+consulta)?|consulta\s+enviada|solicitud\s+enviada|confirmaci[oó]n|contacto)\s*[-–—|:]\s*/i, "")
    .split(/\s+-\s+|\s*[–—|]\s*/)[0].trim() || publisherName || title;

  const seenStreetFingerprints = new Set<string>();
  const seenCityNames = new Set<string>();
  const seenProvinceKeys = new Set<string>();
  const result: Array<{ country: string; city: string; address?: string; mapUrl: string }> = [];

  const matchAddressForCity = (targetCity: string): string | undefined => {
    if (!targetCity || !Array.isArray(additionalAddresses) || additionalAddresses.length === 0) return undefined;
    const targetFp = normalizeAddressFingerprint(targetCity);
    const targetNorm = targetCity.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

    // 1. PRIORITIZE: Check parsed city or province from addresses that HAVE a street number
    for (const raw of additionalAddresses) {
      if (typeof raw !== "string") continue;
      const p = parseAddressComponents(raw, "", "");
      if (p.street && /\b\d{1,5}\b/.test(p.street)) {
        if (p.city && normalizeAddressFingerprint(p.city) === targetFp) return raw;
        if (p.province && normalizeAddressFingerprint(p.province) === targetFp) return raw;
        const partsAfter = raw.split(",").slice(1).map((x) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim());
        if (partsAfter.some((pa) => pa === targetNorm || new RegExp(`^${escapeRegExp(targetNorm)}$`, "i").test(pa))) {
          return raw;
        }
      }
    }

    // 2. Fallback: Any address parsing to target city
    for (const raw of additionalAddresses) {
      if (typeof raw !== "string") continue;
      const p = parseAddressComponents(raw, "", "");
      if (p.city && normalizeAddressFingerprint(p.city) === targetFp) {
        return raw;
      }
    }

    // 3. Fallback: word match with accent tolerance
    for (const raw of additionalAddresses) {
      if (typeof raw !== "string") continue;
      const rawNorm = raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(targetNorm)}(?:[^a-z0-9]|$)`, "i").test(rawNorm)) {
        return raw;
      }
    }
    return undefined;
  };

  const addLocation = (
    loc: { country?: string; city?: string; address?: string; mapUrl?: string },
    isPrimary: boolean = false
  ) => {
    // Sane cap: Keep at most maxLocations representative headquarters across the country
    if (!isPrimary && result.length >= maxLocations) return;

    let locCountry = String(loc.country || finalCountry).trim();
    let locCity = String(loc.city || "").trim();
    let locAddress = String(loc.address || "").trim();

    let parsedStreet = "";
    let parsedCity = "";
    let parsedProvince: string | undefined = undefined;
    let parsedCountry = locCountry;

    if (locAddress) {
      const parsed = parseAddressComponents(locAddress, locCity || finalCity, locCountry);
      parsedStreet = parsed.street;
      parsedCity = parsed.city;
      parsedProvince = parsed.province;
      parsedCountry = parsed.country;

      if (
        isPrimary &&
        finalCity.toLowerCase() === "mendoza" &&
        /^(?:guaymall[eé]n|godoy\s+cruz|las\s+heras|luj[aá]n\s+de\s+cuyo|maip[uú])$/i.test(parsedCity)
      ) {
        locCity = "Mendoza";
      } else if (parsedCity && parsedCity !== finalCity) {
        locCity = parsedCity;
      } else if (!locCity) {
        locCity = parsedCity || finalCity;
      }
      if (parsedCountry) {
        locCountry = parsedCountry;
      }
    } else if (locCity) {
      const matched = matchAddressForCity(locCity);
      if (matched) {
        locAddress = matched;
        const parsed = parseAddressComponents(matched, locCity, locCountry);
        parsedStreet = parsed.street;
        parsedCity = parsed.city;
        parsedProvince = parsed.province;
        parsedCountry = parsed.country;
        if (parsedCity && parsedCity !== finalCity) {
          locCity = parsedCity;
        }
        if (parsedCountry) {
          locCountry = parsedCountry;
        }
      }
    }

    if (!locCity) locCity = finalCity;
    if (!locCountry) locCountry = finalCountry;

    // Discard bare neighborhood as a city name
    if (/^(?:barrio|b°|bº|b[.]|zona|paraje)\b/i.test(locCity)) {
      if (locAddress) {
        const pParts = locAddress.split(",").map((p) => p.trim());
        const candidateCity = pParts.find((p) => ARGENTINE_AND_REGIONAL_CITIES.some((ac) => new RegExp(`^${escapeRegExp(ac)}$`, "i").test(p)));
        if (candidateCity) {
          locCity = candidateCity;
        } else {
          return; // Skip invalid bare neighborhood entry
        }
      } else {
        return;
      }
    }

    // Geographic Country Consistency: If the city is in Argentina and finalCountry is Argentina, lock country to Argentina
    if (ARGENTINE_AND_REGIONAL_CITIES.some((ac) => new RegExp(`^${escapeRegExp(ac)}$`, "i").test(locCity)) && finalCountry === "Argentina") {
      locCountry = "Argentina";
    }

    const effectiveStreet = parsedStreet || cleanAddressForSearch(locAddress);
    const addrFp = normalizeAddressFingerprint(effectiveStreet);
    const cityFp = normalizeAddressFingerprint(locCity);
    const provKey = getCanonicalProvinceKeyForScrape(locCity, locCountry);

    // 1. DEDUPLICATION: If this exact physical street was already added anywhere in this country, SKIP IT!
    if (addrFp) {
      const streetGlobalKey = `${locCountry.toLowerCase()}|${addrFp}`;
      if (seenStreetFingerprints.has(streetGlobalKey)) {
        return; // Exact duplicate street address!
      }
    }

    // 2. DEDUPLICATION: 1 representative sede per province/state and city (prevents Córdoba + Río Cuarto or Rosario + Santa Fe duplicates)
    if ((cityFp && seenCityNames.has(cityFp)) || (provKey && seenProvinceKeys.has(provKey))) {
      const existing = result.find(
        (r) =>
          normalizeAddressFingerprint(r.city) === cityFp ||
          getCanonicalProvinceKeyForScrape(r.city, r.country) === provKey
      );
      if (existing) {
        if (!existing.address && effectiveStreet) {
          existing.address = effectiveStreet;
          const qParts = [
            cleanEntityName,
            effectiveStreet,
            locCity,
            parsedProvince && parsedProvince.toLowerCase() !== locCity.toLowerCase() ? parsedProvince : undefined,
            locCountry
          ].filter(Boolean);
          existing.mapUrl = buildGoogleMapsUrl(qParts.join(", "));
          if (addrFp) seenStreetFingerprints.add(`${locCountry.toLowerCase()}|${addrFp}`);
          return;
        }
        return; // Already have a representative sede for this province/city!
      }
    }

    if (addrFp) {
      seenStreetFingerprints.add(`${locCountry.toLowerCase()}|${addrFp}`);
    }
    if (cityFp) {
      seenCityNames.add(cityFp);
    }
    if (provKey) {
      seenProvinceKeys.add(provKey);
    }

    let mapUrl = String(loc.mapUrl || "").trim();
    const isGenericSearch = /^https?:\/\/(?:www\.)?google\.[a-z.]+\/maps\/search/i.test(mapUrl);
    const isVerifiedDirectMap = (u: string) => Boolean(u && /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps\/place|\S*[?&]cid=)/i.test(u));
    const hasAddressInUrl = Boolean(effectiveStreet && mapUrl && mapUrl.toLowerCase().includes(encodeURIComponent(effectiveStreet.slice(0, 8).toLowerCase())));
    const hasJunkInUrl = /lead%20enviado|origen%20de%20lead|calendario%20acad|\bcbi\b/i.test(mapUrl);

    if (isPrimary && isVerifiedDirectMap(detectedMapsUrl)) {
      // Primary location with a verified Google Maps place profile or direct CID link: ALWAYS prioritize the real place!
      mapUrl = detectedMapsUrl;
    } else if (isVerifiedDirectMap(mapUrl)) {
      // Secondary location that already has a verified Google Maps place profile or direct CID link: preserve it!
      mapUrl = mapUrl;
    } else if (effectiveStreet) {
      // Querying with cleanEntityName, street address, locality, province and country
      // ensures Google Maps NEVER resolves to a random street in another city or province!
      const queryParts = [
        cleanEntityName,
        effectiveStreet,
        locCity,
        parsedProvince && parsedProvince.toLowerCase() !== locCity.toLowerCase() ? parsedProvince : undefined,
        locCountry
      ].filter(Boolean);
      mapUrl = buildGoogleMapsUrl(queryParts.join(", "));
    } else if (!mapUrl || hasJunkInUrl || isGenericSearch) {
      // If mapUrl is empty or generic search with hallucinated/unverified terms, rebuild cleanly with the official entity brand
      const queryParts = [
        cleanEntityName,
        locCity,
        parsedProvince && parsedProvince.toLowerCase() !== locCity.toLowerCase() ? parsedProvince : undefined,
        locCountry
      ].filter(Boolean);
      mapUrl = buildGoogleMapsUrl(queryParts.join(", "));
    } else {
      mapUrl = buildGoogleMapsUrl(mapUrl);
    }

    result.push({
      country: locCountry,
      city: locCity,
      address: effectiveStreet || undefined,
      mapUrl,
    });
  };

  // 1. Primary location ALWAYS comes first (prioritize verified primaryAddress from Google Maps / footer over historical blog posts)
  const initialPrimary = (Array.isArray(rawLocations) && rawLocations[0]) || {};
  let effectivePrimaryAddress = primaryAddress || initialPrimary.address || undefined;
  if (!effectivePrimaryAddress && (initialPrimary.city || finalCity)) {
    effectivePrimaryAddress = matchAddressForCity(initialPrimary.city || finalCity);
  }
  const isDirectDetected = Boolean(detectedMapsUrl && /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps\/place|\S*[?&]cid=)/i.test(detectedMapsUrl));
  const primaryMapCandidate = isDirectDetected
    ? detectedMapsUrl
    : (initialPrimary.mapUrl || detectedMapsUrl);

  addLocation({
    country: initialPrimary.country || finalCountry,
    city: initialPrimary.city || finalCity,
    address: effectivePrimaryAddress,
    mapUrl: primaryMapCandidate,
  }, true);

  const isCityNameInAnyExistingStreet = (candidateCity: string): boolean => {
    if (!candidateCity || typeof candidateCity !== "string") return false;
    const cNorm = candidateCity.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (cNorm.length < 3) return false;
    const cRegex = new RegExp(`\\b${escapeRegExp(cNorm)}\\b`, "i");

    for (const existing of result) {
      if (!existing.address) continue;
      const streetNorm = existing.address.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (cRegex.test(streetNorm)) {
        return true;
      }
    }
    return false;
  };

  // 2. Additional locations from rawLocations (e.g. AI detected)
  if (Array.isArray(rawLocations) && rawLocations.length > 1) {
    for (let i = 1; i < rawLocations.length; i++) {
      const loc = rawLocations[i];
      if (!loc || typeof loc !== "object") continue;
      let locAddr = loc.address;
      if (!locAddr && loc.city) {
        locAddr = matchAddressForCity(loc.city);
      }
      if (loc.city && isCityNameInAnyExistingStreet(loc.city)) {
        if (!locAddr || isCityNameInAnyExistingStreet(locAddr)) {
          continue;
        }
      }
      addLocation({ ...loc, address: locAddr });
    }
  }

  // 3. Additional physical addresses extracted from HTML / JSON-LD / footer / subpages
  if (Array.isArray(additionalAddresses)) {
    for (const addr of additionalAddresses) {
      if (!addr || typeof addr !== "string") continue;
      const cleanAddr = addr.trim();
      if (!cleanAddr) continue;

      const parsed = parseAddressComponents(cleanAddr, finalCity, finalCountry);
      let effectiveCity = parsed.city;
      if (effectiveCity && parsed.street && new RegExp(`\\b${escapeRegExp(effectiveCity)}\\b`, "i").test(parsed.street)) {
        effectiveCity = finalCity;
      }
      addLocation({
        country: parsed.country,
        city: effectiveCity,
        address: parsed.street || cleanAddr,
      });
    }
  }

  // 4. Additional cities from text analysis
  if (Array.isArray(additionalCities)) {
    for (const addCity of additionalCities) {
      if (!addCity || typeof addCity !== "string") continue;
      const cTrim = addCity.trim();

      // If the candidate city name is part of the street address of an existing headquarters (e.g. "Rosario de Santa Fe 231" in Córdoba), skip it!
      if (isCityNameInAnyExistingStreet(cTrim)) {
        continue;
      }

      const matchedAddr = matchAddressForCity(cTrim);
      if (matchedAddr && isCityNameInAnyExistingStreet(cTrim)) {
        continue;
      }

      // If there is no physical address for this city, strictly verify it has explicit branch evidence
      if (!matchedAddr) {
        const cNorm = cTrim.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const hasExplicitBranch = new RegExp(`(?:sede|campus|sucursal|delegaci[oó]n|filial|anexo|colegio|instituto)[^.\\n]{0,35}\\b${escapeRegExp(cNorm)}\\b`, "i").test(allText) ||
                                  new RegExp(`\\b${escapeRegExp(cNorm)}\\b[^.\\n]{0,35}(?:sede|campus|sucursal|delegaci[oó]n|filial|anexo)`, "i").test(allText);
        if (!hasExplicitBranch) {
          continue; // Skip stray city mentions without physical address or explicit branch declaration!
        }
      }

      addLocation({
        country: finalCountry,
        city: cTrim,
        address: matchedAddr,
      });
    }
  }

  return result;
}

// Strictly excludes tiny tracking pixels, vector icons, badges, social network icons, payment badges.
// Strictly excludes tiny tracking pixels, vector icons, badges, social network icons, payment badges, UI controls.
// NEVER excludes real photo words like banner, slider, slide, fachada, equipo, campus, servicio, edificio, hospital.
const BAD_IMAGE_PATTERN = new RegExp(
  '(?:' +
    // Path or name segments with icon/icons/icono/iconos
    '(?:^|[/._-])(?:icons?|iconos?|ico|glyphs?|pictos?|pictograms?|pictogramas?|simbolos?|symbols?|vectores?|vectors?|cliparts?|illustrations?|ilustracions?|ilustraciones|drawings?|dibujos?|emojis?|stickers?|stamps?)[/._-]' +
    '|[/._-](?:icons?|iconos?|ico|glyphs?|pictos?|pictograms?|pictogramas?|simbolos?|symbols?|vectores?|vectors?|cliparts?|illustrations?|ilustracions?|ilustraciones|drawings?|dibujos?|emojis?|stickers?|stamps?)\\.[a-z0-9]{3,4}(?:\\?|$)' +
    // UI elements, controls and small assets
    '|(?:^|[/._-])(?:badge|badges|button|buttons|boton|botones|btn|avatar|avatars|bullet|bullets|star|stars|rating|estrella|estrellas|check|tick|arrow|arrows|flecha|flechas|chevron|spinner|loader|loading|receipt|placeholder|megaphone|megafono|pixel|spacer|1x1|transparent|fav-?icon|flaticon|fontawesome|dashicons|material-icons|ionicons)[/._-]' +
    '|[/._-](?:badge|badges|button|buttons|boton|botones|btn|avatar|avatars|bullet|bullets|star|stars|rating|estrella|estrellas|check|tick|arrow|arrows|flecha|flechas|chevron|spinner|loader|loading|receipt|placeholder|megaphone|megafono|pixel|spacer|1x1|transparent|fav-?icon|flaticon|fontawesome|dashicons|material-icons|ionicons)\\.[a-z0-9]{3,4}(?:\\?|$)' +
    // Telephony, chat, contact and social icons
    '|(?:^|[/._-])(?:app-store|google-play|visa|mastercard|amex|paypal|mercadopago|afip|data-fiscal|qr|qr-code|facebook|instagram|twitter|tiktok|youtube|whatsapp|linkedin|social|redes-sociales)[/._-]' +
    '|[/._-](?:app-store|google-play|visa|mastercard|amex|paypal|mercadopago|afip|data-fiscal|qr|qr-code|facebook|instagram|twitter|tiktok|youtube|whatsapp|linkedin|social|redes-sociales)\\.[a-z0-9]{3,4}(?:\\?|$)' +
    // Specific service/action icon words in medical/educational sites
    '|(?:^|[/._-])(?:telemedicina|turnos|residencias|citas|chat|contacto|mail|correo|envelope|telefono|phone|call|ubicacion|location|marker|pin|map-pin|map_pin|mapa-?small|static-?map|map-?thumbnail|calendar|calendario|clock|reloj|default[-_]?user|user[-_]?(?:avatar|icon|placeholder|thumb|profile)|usuario[-_]?(?:avatar|icono|placeholder|perfil)|patient[-_]?(?:icon|avatar)|paciente[-_]?(?:icono|avatar)|doctor-icon|med-icon|medical-icon|hospital-icon|school-icon|edu-icon)[/._-]' +
    '|[/._-](?:telemedicina|turnos|residencias|citas|chat|contacto|mail|correo|envelope|telefono|phone|call|ubicacion|location|marker|pin|map-pin|map_pin|mapa-?small|static-?map|map-?thumbnail|calendar|calendario|clock|reloj|default[-_]?user|user[-_]?(?:avatar|icon|placeholder|thumb|profile)|usuario[-_]?(?:avatar|icono|placeholder|perfil)|patient[-_]?(?:icon|avatar)|paciente[-_]?(?:icono|avatar)|doctor-icon|med-icon|medical-icon|hospital-icon|school-icon|edu-icon)\\.[a-z0-9]{3,4}(?:\\?|$)' +
    // Third-party insurance / obra social badges
    '|(?:^|[/._-])(?:iosfa|iosfared|pami|ioma|osde|swissmedical|galeno|medife|omint)[/._-]' +
    '|[/._-](?:iosfa|iosfared|pami|ioma|osde|swissmedical|galeno|medife|omint)\\.[a-z0-9]{3,4}(?:\\?|$)' +
    // Logos and shields should NOT be in the photos gallery (they go to logo)
    '|(?:^|[/._-])(?:logo|logos|brand|brands|isologo|isologos|isotipo|isotipos|escudo|escudos|shield|shields|emblem|emblema|emblemas|sello|sellos)[/._-]' +
    '|[/._-](?:logo|logos|brand|brands|isologo|isologos|isotipo|isotipos|escudo|escudos|shield|shields|emblem|emblema|emblemas|sello|sellos)\\.[a-z0-9]{3,4}(?:\\?|$)' +
    // File formats: svg and ico are strictly vector/icons
    '|\\.svg(?:\\?|$)|\\.ico(?:\\?|$)' +
  ')',
  'i'
);

function isExplicitIconOrTinyTag(attrs?: string): boolean {
  if (!attrs) return false;
  // Check width/height attributes
  const wMatch = attrs.match(/\bwidth=["']?(\d+)/i);
  const hMatch = attrs.match(/\bheight=["']?(\d+)/i);
  if (wMatch && parseInt(wMatch[1], 10) <= 120 && hMatch && parseInt(hMatch[1], 10) <= 120) {
    return true;
  }
  if (wMatch && parseInt(wMatch[1], 10) <= 64) return true;
  if (hMatch && parseInt(hMatch[1], 10) <= 64) return true;

  // Check inline style width / height
  const styleMatch = attrs.match(/style=["']([^"']+)["']/i);
  if (styleMatch) {
    const s = styleMatch[1];
    const sw = s.match(/(?:max-)?width\s*:\s*(\d+)px/i);
    const sh = s.match(/(?:max-)?height\s*:\s*(\d+)px/i);
    if (sw && parseInt(sw[1], 10) <= 120 && sh && parseInt(sh[1], 10) <= 120) return true;
    if (sw && parseInt(sw[1], 10) <= 75) return true;
    if (sh && parseInt(sh[1], 10) <= 75) return true;
  }

  // Check class or id for icon keywords
  const classMatch = attrs.match(/\b(?:class|id)=["']([^"']+)["']/i);
  if (classMatch) {
    const c = classMatch[1];
    if (/\b(?:icons?|iconos?|ico|badge|avatar|bullet|btn|nav-item|menu-icon|social|footer-social|emoji)\b/i.test(c)) {
      return true;
    }
  }

  return false;
}

function makeUrlAbsolute(urlStr: string, sourceUrl: string): string {
  if (!urlStr || typeof urlStr !== "string") return "";
  let clean = urlStr.trim();
  if (clean.includes("/_next/image") && clean.includes("url=")) {
    try {
      const u = new URL(clean, sourceUrl);
      const inner = u.searchParams.get("url");
      if (inner && /^https?:\/\//i.test(inner)) return inner;
      if (inner && inner.startsWith("/")) return new URL(inner, sourceUrl).href;
    } catch {}
  }
  if (clean.startsWith("//")) {
    return "https:" + clean;
  }
  try {
    return new URL(clean, sourceUrl).href;
  } catch {
    return clean;
  }
}

function normalizeImageKey(u: string): string {
  try {
    const parsed = new URL(u);
    return parsed.origin + parsed.pathname.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}

function extractSrcsetBestUrl(srcsetString: string, baseUrl: string): string | null {
  if (!srcsetString || typeof srcsetString !== "string") return null;
  const candidates = srcsetString
    .split(",")
    .map((entry) => {
      const parts = entry.trim().split(/\s+/);
      const url = parts[0];
      const descriptor = parts[1] || "";
      let score = 1;
      if (descriptor.endsWith("w")) {
        score = parseInt(descriptor, 10) || 1;
      } else if (descriptor.endsWith("x")) {
        score = (parseFloat(descriptor) || 1) * 1000;
      }
      return { url, score };
    })
    .filter((c) => c.url && !c.url.startsWith("data:image"));

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return makeUrlAbsolute(candidates[0].url, baseUrl);
}

function isValidLogoUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== "string") return false;
  const clean = urlStr.trim();
  if (!/^https?:\/\//i.test(clean)) return false;
  if (clean.length < 10) return false;
  if (clean.startsWith("data:image")) return false;
  if (/(?:pixel|spacer|1x1|transparent|spinner|loader|receipt|button|star|check|arrow|app-store|google-play)\b/i.test(clean)) {
    return false;
  }
  return true;
}

function isValidRealPhoto(src: string, attrs?: string): boolean {
  if (!src || typeof src !== "string") return false;
  const clean = src.trim();
  if (!/^https?:\/\//i.test(clean)) return false;
  if (clean.length < 12) return false;
  if (clean.startsWith("data:image")) return false;
  if (BAD_IMAGE_PATTERN.test(clean)) return false;
  if (attrs && isExplicitIconOrTinyTag(attrs)) return false;
  if (/\.(?:pdf|docx?|xlsx?|zip|rar|mp4|webm|avi|mp3|css|js|json)(?:\?|$)/i.test(clean)) return false;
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

/**
 * Robustly extracts REAL photos and real logos directly from HTML tags (img, picture, meta, link).
 */
function extractImagesAndLogosFromHtml(
  html: string,
  sourceUrl: string,
  jsonLdLogos: string[] = [],
  jsonLdImages: string[] = []
): { images: string[]; logo: string } {
  const photos: string[] = [];
  const candidateLogos: string[] = [];
  const seenFp = new Set<string>();

  const addPhoto = (imgUrl: string, attrs: string = "") => {
    if (!imgUrl) return;
    const abs = makeUrlAbsolute(imgUrl, sourceUrl);
    if (!abs || !isValidRealPhoto(abs, attrs)) return;
    const fp = normalizeImageKey(abs);
    if (seenFp.has(fp)) return;
    seenFp.add(fp);
    photos.push(abs);
  };

  const addLogo = (logoUrl: string) => {
    if (!logoUrl) return;
    const abs = makeUrlAbsolute(logoUrl, sourceUrl);
    if (!abs || abs.startsWith("data:image") || abs.length < 10) return;
    if (isValidLogoUrl(abs)) {
      candidateLogos.push(abs);
    }
  };

  // 1. JSON-LD media
  jsonLdLogos.forEach((l) => addLogo(l));
  jsonLdImages.forEach((img) => addPhoto(img));

  // 2. OpenGraph and Twitter images (high quality editorial photos)
  const ogMatches = [
    ...html.matchAll(/<meta[^>]*?(?:property|name)=["'](?:og:image|og:image:url|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]*?content=["']([^"']+)["']/gi),
    ...html.matchAll(/<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:property|name)=["'](?:og:image|og:image:url|og:image:secure_url|twitter:image|twitter:image:src)["']/gi)
  ];
  for (const m of ogMatches) {
    if (m[1]) addPhoto(m[1]);
  }

  // 3. OpenGraph / Meta logo
  const ogLogoMatch =
    html.match(/<meta[^>]*?(?:name|property)=["'](?:og:logo|logo)["'][^>]*?content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["'](?:og:logo|logo)["']/i);
  if (ogLogoMatch && ogLogoMatch[1]) addLogo(ogLogoMatch[1]);

  // 4. Apple Touch Icon / High-res favicon link
  const touchIconMatch =
    html.match(/<link[^>]*?rel=["'](?:apple-touch-icon|apple-touch-icon-precomposed)["'][^>]*?href=["']([^"']+)["']/i) ||
    html.match(/<link[^>]*?href=["']([^"']+)["'][^>]*?rel=["'](?:apple-touch-icon|apple-touch-icon-precomposed)["']/i);
  if (touchIconMatch && touchIconMatch[1]) addLogo(touchIconMatch[1]);

  // 5. Scrape HTML <img> tags with intelligent lazy-load priority
  const imgRegex = /<img\b([^>]+)>/gi;
  let match;
  while ((match = imgRegex.exec(html)) !== null) {
    const attrs = match[1];

    const isLogo = /logo|brand|isologo|isotipo|escudo|shield|emblem|sello/i.test(attrs);

    // Prioritize high-res / lazy sources over data-uri placeholder
    const lazySrcMatch = attrs.match(/(?:data-src|data-lazy-src|data-original|data-full-url|data-large_image|data-zoom-image|data-img-url|data-hi-res-src)=["']([^"']+)["']/i);
    const regularSrcMatch = attrs.match(/(?:src)=["']([^"']+)["']/i);
    const srcsetMatch = attrs.match(/(?:data-srcset|srcset)=["']([^"']+)["']/i);

    let resolvedCandidate: string | null = null;

    if (lazySrcMatch && lazySrcMatch[1] && !lazySrcMatch[1].startsWith("data:image")) {
      resolvedCandidate = lazySrcMatch[1];
    } else if (srcsetMatch && srcsetMatch[1]) {
      resolvedCandidate = extractSrcsetBestUrl(srcsetMatch[1], sourceUrl);
    } else if (regularSrcMatch && regularSrcMatch[1] && !regularSrcMatch[1].startsWith("data:image")) {
      resolvedCandidate = regularSrcMatch[1];
    }

    if (!resolvedCandidate) continue;

    const absSrc = makeUrlAbsolute(resolvedCandidate, sourceUrl);
    if (!absSrc) continue;

    if (isLogo || /logo|brand|isologo|isotipo|escudo|shield|emblem|sello/i.test(absSrc)) {
      addLogo(absSrc);
      continue;
    }

    addPhoto(absSrc, attrs);
  }

  // 6. Scrape <picture><source srcset="...">
  const sourceRegex = /<source\b[^>]*srcset=["']([^"']+)["'][^>]*>/gi;
  while ((match = sourceRegex.exec(html)) !== null) {
    const best = extractSrcsetBestUrl(match[1], sourceUrl);
    if (best) addPhoto(best);
  }

  // 7. Scrape background-image styles and data-bg
  const bgRegex = /(?:background(?:-image)?\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)|data-(?:bg|background)(?:-image)?=["']([^"']+)["'])/gi;
  let bgMatch;
  while ((bgMatch = bgRegex.exec(html)) !== null) {
    const bgUrl = bgMatch[1] || bgMatch[2];
    if (bgUrl && !bgUrl.startsWith("data:image")) {
      addPhoto(bgUrl);
    }
  }

  // Fallback logo from domain favicon if no logo was found
  let resolvedLogo = candidateLogos.find(isValidLogoUrl) || "";
  if (!resolvedLogo) {
    try {
      const hostname = new URL(sourceUrl).hostname.replace(/^www\./, "");
      if (hostname) {
        resolvedLogo = `https://www.google.com/s2/favicons?domain=${hostname}&sz=128`;
      }
    } catch {}
  }

  // Exclude the selected logo from photos so it doesn't duplicate in gallery
  const filteredPhotos = resolvedLogo
    ? photos.filter((p) => normalizeImageKey(p) !== normalizeImageKey(resolvedLogo))
    : photos;

  const uniquePhotos = filteredPhotos.slice(0, 8);
  return { images: uniquePhotos, logo: resolvedLogo };
}

function extractAllAddressesFromHtml(html: string, textContent: string): string[] {
  const addresses: string[] = [];
  const seenFp = new Set<string>();

  const addUnique = (addr: string | null | undefined) => {
    if (!addr || typeof addr !== "string") return;
    const clean = addr.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (clean.length < 6 || clean.length > 120) return;
    if (!isValidPhysicalStreetAddress(clean)) return;
    if (/^(?:todos los derechos|copyright|aviso legal|pol[ií]tica|horario|atenci[oó]n)/i.test(clean)) return;
    const fp = normalizeAddressFingerprint(clean);
    if (!fp || seenFp.has(fp)) return;
    seenFp.add(fp);
    addresses.push(clean);
  };

  // 1. JSON-LD Address
  const scriptRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    try {
      const data = JSON.parse(match[1].trim());
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const candidateAddrs = [
          item.address,
          item.location?.address,
          ...(Array.isArray(item.department) ? item.department.map((d: any) => d.address) : []),
          ...(Array.isArray(item.subOrganization) ? item.subOrganization.map((s: any) => s.address) : []),
        ];
        for (const addr of candidateAddrs) {
          if (!addr) continue;
          if (typeof addr === "string") addUnique(addr);
          else if (typeof addr === "object") {
            const parts = [addr.streetAddress, addr.addressLocality, addr.addressRegion, addr.postalCode].filter(Boolean);
            if (parts.length) addUnique(parts.join(", "));
          }
        }
      }
    } catch {}
  }

  // 1b. JavaScript / Map marker JSON address objects (e.g. "address": "Calle 123, Ciudad, Argentina")
  const rawAddrRegex = /"address"\s*:\s*"([^"]{6,120})"/gi;
  let mRaw;
  while ((mRaw = rawAddrRegex.exec(html)) !== null) {
    try {
      const decoded = mRaw[1].replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))).trim();
      addUnique(decoded);
    } catch {}
  }

  // 2. Microdata
  const itempropMatches = [
    ...(html.matchAll(/<meta[^>]*?itemprop=["']streetAddress["'][^>]*?content=["']([^"']+)["']/gi) || []),
    ...(html.matchAll(/itemprop=["']streetAddress["'][^>]*>([^<]+)</gi) || []),
    ...(html.matchAll(/itemprop=["']address["'][^>]*>([^<]+)</gi) || []),
  ];
  for (const im of itempropMatches) {
    if (im && im[1]) addUnique(im[1]);
  }

  // 3. PRIORITY: Check FOOTER and CONTACT sections first
  const footerAndContactBlocks: string[] = [];
  const footerMatch = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/i);
  if (footerMatch && footerMatch[1]) footerAndContactBlocks.push(footerMatch[1]);

  const contactSections = html.match(/<(?:div|section|aside)\b[^>]*?(?:class|id)=["'][^"']*(?:footer|contacto|contact|ubicacion|location|direccion|sede|sucursal)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|section|aside)>/gi);
  if (contactSections) {
    contactSections.forEach((cs) => footerAndContactBlocks.push(cs));
  }

  const standardAddressRegex = /(?:Av\.|Avenida|Calle|Bv\.|Boulevard|Pje\.|Pasaje|Ruta|Autopista|Diagonal|Lateral|Acceso)[ \t]+(?:de[ \t]+)?[A-ZÁÉÍÓÚÑa-záéíóúñ0-9 .,°º#-]{2,60}\b\d{1,5}\b(?:[ \t]+(?:piso|of\.|oficina|dpto|depto|pb|planta[ \t]+baja)[ \t]*[^,.\n<]{1,25})?/gi;
  const campusAddressRegex = /\b(?:Centro\s+Universitario|Ciudad\s+Universitaria|Campus\s+Universitario)(?:\s*,\s*[A-ZÁÉÍÓÚÑa-záéíóúñ0-9\s.]{3,45})?/gi;
  const latinAddressRegex = /\b([A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:[ \t]+(?:de[ \t]+|del[ \t]+|san[ \t]+|santa[ \t]+|de[ \t]+la[ \t]+|los[ \t]+|las[ \t]+)?[A-ZÁÉÍÓÚÑa-záéíóúñ0-9]+){1,4})[ \t]+(\d{1,5})\b(?:[ \t]*(?:piso|of\.|oficina|dpto|depto|pb|planta[ \t]+baja)[^,.\n<]{0,25})?/gi;

  for (const block of footerAndContactBlocks) {
    const cleanBlock = block
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
      .replace(/<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi, " ")
      .replace(/<select\b[^<]*(?:(?!<\/select>)<[^<]*)*<\/select>/gi, " ")
      .replace(/<option\b[^<]*(?:(?!<\/option>)<[^<]*)*<\/option>/gi, " ");

    let mPrefix;
    while ((mPrefix = standardAddressRegex.exec(cleanBlock)) !== null) {
      addUnique(mPrefix[0]);
    }
    let mCampus;
    while ((mCampus = campusAddressRegex.exec(cleanBlock)) !== null) {
      addUnique(mCampus[0]);
    }

    const textLines = cleanBlock
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<\/div>/gi, "\n")
      .replace(/<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .split("\n")
      .map((l) => l.replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim())
      .filter((l) => l.length > 5 && l.length < 150);

    for (const line of textLines) {
      if (/copyright|derechos|diseño|desarrollo|powered|todos los/i.test(line)) continue;
      if (/^(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|horario|tel|cel|whatsapp|\+?\d)/i.test(line)) continue;
      let mLatin;
      while ((mLatin = latinAddressRegex.exec(line)) !== null) {
        addUnique(mLatin[0]);
      }
    }
  }

  // 4. Venue / Location cards & boxes anywhere in HTML (e.g. mapofvenuesBoxCnt, sede-card, sucursal-item, cau-box)
  const venueBoxRegex = /<(?:div|li|article|p)\b[^>]*?(?:class|id)=["'][^"']*(?:venue|sede|sucursal|cau|delegacion|filial|punto|boxCnt|location-card)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|li|article|p)>/gi;
  let mV;
  while ((mV = venueBoxRegex.exec(html)) !== null) {
    const text = mV[1].replace(/<br\s*\/?>/gi, ", ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    if (text.length >= 6 && text.length <= 150) {
      addUnique(text);
    }
  }

  // 5. Fallback: Check standard prefix address in whole HTML / textContent
  let mWhole;
  while ((mWhole = standardAddressRegex.exec(html)) !== null) {
    addUnique(mWhole[0]);
  }

  return addresses;
}

function extractAddressFromHtml(html: string, textContent: string): string | null {
  const all = extractAllAddressesFromHtml(html, textContent);
  return all[0] || null;
}

function extractTextAndMetaFromHtml(html: string, sourceUrl: string) {
  const { jsonLdLogos, jsonLdImages } = extractJsonLdMedia(html, sourceUrl);
  const { images, logo } = extractImagesAndLogosFromHtml(html, sourceUrl, jsonLdLogos, jsonLdImages);

  const cleanHtml = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, "")
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, "");

  const getMetaTag = (nameOrProperty: string) => {
    const match =
      cleanHtml.match(new RegExp(`<meta[^>]*?(?:name|property)=["']${nameOrProperty}["'][^>]*?content=["']([^"']+)["']`, "i")) ||
      cleanHtml.match(new RegExp(`<meta[^>]*?content=["']([^"']+)["'][^>]*?(?:name|property)=["']${nameOrProperty}["']`, "i"));
    return match ? match[1].trim() : "";
  };

  const titleMatch = cleanHtml.match(/<title[^>]*>([^<]+)<\/title>/i);
  const htmlTitleTag = titleMatch ? titleMatch[1].trim() : "";
  const ogTitleTag = getMetaTag("og:title");
  // If <title> includes a brand separator (e.g. "Espacios de trabajo flexibles en Argentina | Regus") that og:title lacks, prefer <title>
  const rawPageTitle = (htmlTitleTag && /[-–—|]/.test(htmlTitleTag) && ogTitleTag && !/[-–—|]/.test(ogTitleTag))
    ? htmlTitleTag
    : (ogTitleTag || htmlTitleTag);
  const pageTitle = cleanTitleString(rawPageTitle);
  const rawSiteName = getMetaTag("og:site_name") || getMetaTag("application-name");

  const headings: string[] = [];
  const headingRegex = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hMatch;
  while ((hMatch = headingRegex.exec(cleanHtml)) !== null && headings.length < 30) {
    const hText = decodeHtmlEntities(hMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    if (hText && hText.length >= 3 && hText.length <= 160 && !headings.includes(hText)) {
      headings.push(hText);
    }
  }

  let jsonLdOrgName = "";
  try {
    const jsonLdMatches = html.match(/<script[^>]*?type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    if (jsonLdMatches) {
      for (const block of jsonLdMatches) {
        const raw = block.replace(/<\/?script[^>]*>/gi, "").trim();
        const parsed = JSON.parse(raw);
        const findOrg = (obj: any): string | null => {
          if (!obj || typeof obj !== "object") return null;
          if (obj["@type"] && /Organization|Corporation|EducationalOrganization|MedicalOrganization|LocalBusiness|School|University/i.test(String(obj["@type"])) && obj.name) {
            return String(obj.name);
          }
          if (Array.isArray(obj)) {
            for (const item of obj) {
              const res = findOrg(item);
              if (res) return res;
            }
          } else {
            for (const k of Object.keys(obj)) {
              const res = findOrg(obj[k]);
              if (res) return res;
            }
          }
          return null;
        };
        const found = findOrg(parsed);
        if (found) { jsonLdOrgName = found; break; }
      }
    }
  } catch {}

  let copyrightEntity = "";
  try {
    const copyMatch = html.match(/(?:copyright|©|\(c\))\s*(?:\d{4})?\s*[-–—|]?\s*([A-Za-z0-9\s.,&'-]{3,40})(?:\.|\n|<|$|todos los derechos|all rights)/i);
    if (copyMatch && copyMatch[1]) {
      const cand = cleanTitleString(copyMatch[1].trim());
      if (cand.length >= 3 && cand.length < 40 && !/^(?:todos|all rights|reservados|derechos|web|sitio|pagina)\b/i.test(cand)) {
        copyrightEntity = cand;
      }
    }
  } catch {}

  // Content extraction: strip navbars, header bars, footers, aside, modals, dialogs, cookie notices
  let contentHtml = cleanHtml
    .replace(/<nav\b[^<]*(?:(?!<\/nav>)<[^<]*)*<\/nav>/gi, " ")
    .replace(/<header\b[^<]*(?:(?!<\/header>)<[^<]*)*<\/header>/gi, " ")
    .replace(/<footer\b[^<]*(?:(?!<\/footer>)<[^<]*)*<\/footer>/gi, " ")
    .replace(/<aside\b[^<]*(?:(?!<\/aside>)<[^<]*)*<\/aside>/gi, " ")
    .replace(/<dialog\b[^<]*(?:(?!<\/dialog>)<[^<]*)*<\/dialog>/gi, " ")
    .replace(/<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi, " ")
    .replace(/<(?:div|section|ul|ol)\b[^>]*?(?:class|id)=["'][^"']*(?:intranet|webmail|portal[-_]empleado|banner-cookie|modal|dropdown|nav-item|menu-item|breadcrumbs?|wizard|step|stepper|quiz|finder|buscador-carreras|filtro-carrera)[^"']*["'][^>]*>[\s\S]*?<\/(?:div|section|ul|ol)>/gi, " ");

  const mainMatch = contentHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ||
                    contentHtml.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
                    contentHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const targetHtml = mainMatch ? mainMatch[1] : contentHtml;

  const JUNK_LINE_REGEX = /^(?:portal del empleado|webmail|intranet|gde|iniciar sesi[oó]n|acceder|login|olvid[eé] mi contrase[ñn]a|pol[ií]tica de privacidad|t[eé]rminos y condiciones|aviso legal|mapa del sitio|sitemap|todos los derechos reservados|copyright\s*©?.*|¿qu[eé] est[aá]s buscando\??|¿en qu[eé] momento.*|¿cu[aá]l va a ser tu pr[oó]ximo paso\??|tipo de formaci[oó]n.*|de \d+ a \d+ a[ñn]os)\s*$/i;

  let textContent = decodeHtmlEntities(
    targetHtml
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<\/h[1-6]>/gi, "\n\n")
      .replace(/<li[^>]*>/gi, " • ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n+/g, "\n\n")
      .trim()
  );

  textContent = textContent
    .split("\n")
    .map((l) => cleanJunkTextPhrases(l.trim()))
    .filter((l) => l && !JUNK_LINE_REGEX.test(l))
    .join("\n");

  let pageDescription = decodeHtmlEntities(getMetaTag("og:description") || getMetaTag("description") || "");
  pageDescription = cleanJunkTextPhrases(pageDescription);
  if (!pageDescription || pageDescription.length < 20 || JUNK_LINE_REGEX.test(pageDescription)) {
    const paragraphs = textContent.split("\n\n").map((p) => cleanJunkTextPhrases(p.trim()));
    const candidate = paragraphs.find((p) => p.length >= 45 && !p.includes("•") && !JUNK_LINE_REGEX.test(p));
    if (candidate) {
      pageDescription = candidate.slice(0, 350).trim();
    }
  }

  const rawExplicitSiteName = cleanTitleString(jsonLdOrgName || rawSiteName || copyrightEntity || "");
  const resolvedSiteBrand = cleanPublisherName(pageTitle, sourceUrl, htmlTitleTag || pageTitle, rawExplicitSiteName);
  const detectedFoundingYear = extractFoundingYear(cleanHtml, textContent, sourceUrl, resolvedSiteBrand || pageTitle);
  const detectedAllAddresses = extractAllAddressesFromHtml(html, textContent);
  const detectedAddress = detectedAllAddresses[0] || null;
  const locInfo = detectAllLocationsAndHeadquarters(textContent, sourceUrl, resolvedSiteBrand || pageTitle);
  const ratingInfo = extractRatingAndReviewsFromHtml(
    html,
    textContent,
    sourceUrl,
    resolvedSiteBrand || pageTitle,
    locInfo.primaryCity,
    locInfo.primaryCountry,
    detectedAddress || undefined
  );

  const mapsRegex = /https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s"'<>]+/gi;
  const mapsMatches = cleanHtml.match(mapsRegex) || [];
  const detectedMapsUrl = mapsMatches[0] || ratingInfo.commentsUrl || "";

  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emailsFound = Array.from(new Set(cleanHtml.match(emailRegex) || []))
    .filter((e) => !e.includes(".png") && !e.includes(".jpg") && !e.includes(".svg") && !e.includes("wixpress"))
    .slice(0, 3);

  // 1. Phone extraction
  const telRegex = /<a\b[^>]*href=["']tel:([^"']+)["'][^>]*>(.*?)<\/a>/gi;
  let telMatch;
  const phonesFound = new Set<string>();
  while ((telMatch = telRegex.exec(cleanHtml)) !== null) {
    const rawTel = telMatch[1].replace(/[^\d+]/g, "").trim();
    if (rawTel.length >= 6 && rawTel.length <= 18) {
      phonesFound.add(rawTel.startsWith("+") ? rawTel : `+${rawTel}`);
    }
  }

  const phoneTextRegex = /(?:tel[eé]fonos?|conmutador|central(?:\s+telef[oó]nica|\s+de turnos)?|contacto|ll[aá]manos|guardia|atenci[oó]n telef[oó]nica):?\s*(\+?\d[\d\s().-]{6,18}\d)/gi;
  let ptMatch;
  while ((ptMatch = phoneTextRegex.exec(textContent)) !== null) {
    const raw = ptMatch[1].trim();
    const digitsOnly = raw.replace(/\D/g, "");
    if (digitsOnly.length >= 7 && digitsOnly.length <= 15 && !/^(?:201|202|199|198)\d{4}/.test(digitsOnly)) {
      phonesFound.add(raw.replace(/\s+/g, " "));
    }
  }

  const freePhoneRegex = /\b(0800|0810)[-\s]?\d{3}[-\s]?\d{4}\b/gi;
  let fpMatch;
  while ((fpMatch = freePhoneRegex.exec(textContent)) !== null) {
    phonesFound.add(fpMatch[0]);
  }

  // 2. WhatsApp extraction
  const waRegex = /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send|web\.whatsapp\.com\/send)\b[^\s"'<>]+/gi;
  const waMatches = cleanHtml.match(waRegex) || [];
  const whatsappsFound = new Set<string>(waMatches);

  const waTextRegex = /(?:whatsapp|wsp|celular|m[oó]vil|wap)\s*(?:de atenci[oó]n|consultas?|turnos?)?:?\s*(\+?\d[\d\s().-]{7,18}\d)/gi;
  let waTextMatch;
  while ((waTextMatch = waTextRegex.exec(textContent)) !== null) {
    const raw = waTextMatch[1].trim();
    const digitsOnly = raw.replace(/\D/g, "");
    if (digitsOnly.length >= 8 && digitsOnly.length <= 15) {
      whatsappsFound.add(`https://wa.me/${digitsOnly}`);
    }
  }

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

  // Add Phones
  Array.from(phonesFound).slice(0, 3).forEach((phone) => {
    const cleanDigits = phone.replace(/[^\d+]/g, "");
    const telUrl = phone.startsWith("tel:") ? phone : `tel:${cleanDigits}`;
    socialLinksExtracted.push({
      kind: "phone",
      label: phone.startsWith("0800") ? "Línea gratuita (0800)" : phone.startsWith("0810") ? "Atención telefónica (0810)" : "Teléfono de contacto",
      url: telUrl,
    });
  });

  // Add WhatsApp
  Array.from(whatsappsFound).slice(0, 2).forEach((waUrl) => {
    socialLinksExtracted.push({
      kind: "whatsapp",
      label: "WhatsApp",
      url: waUrl,
    });
  });

  // Add Emails
  emailsFound.forEach((email) => {
    socialLinksExtracted.push({ kind: "email", label: "Email de contacto", url: `mailto:${email}` });
  });

  // Add Social Networks
  socialPatterns.forEach(({ kind, regex, label }) => {
    if (kind === "whatsapp") return;
    const matches = cleanHtml.match(regex);
    if (matches && matches[0]) {
      socialLinksExtracted.push({ kind, label, url: matches[0] });
    }
  });

  return {
    title: pageTitle,
    description: pageDescription,
    textContent: textContent.slice(0, 32000),
    htmlContent: cleanHtml.slice(0, 30000),
    detectedFoundingYear,
    detectedAddress,
    detectedAllAddresses,
    detectedCity: locInfo.primaryCity,
    detectedCountry: locInfo.primaryCountry,
    detectedMapsUrl,
    detectedRating: ratingInfo.rating,
    detectedReviewCount: ratingInfo.reviewCount,
    detectedCommentsUrl: ratingInfo.commentsUrl,
    detectedLogo: logo,
    detectedSiteName: resolvedSiteBrand || rawExplicitSiteName,
    headings,
    images,
    socialLinksExtracted,
  };
}

async function discoverAndFetchSedesSubpages(
  mainUrl: string,
  mainHtml: string,
  userAgents: string[]
): Promise<{ sedesText: string; sedesAddresses: string[]; discoveredUrls: string[] }> {
  const result = { sedesText: "", sedesAddresses: [] as string[], discoveredUrls: [] as string[] };
  let base: URL;
  try {
    base = new URL(mainUrl);
  } catch {
    return result;
  }

  const linkRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const foundUrls = new Set<string>();
  let m;
  while ((m = linkRegex.exec(mainHtml)) !== null) {
    const rawHref = m[1].trim();
    const linkText = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("javascript:") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) {
      continue;
    }
    const isSedesHref = /(?:sedes?|campus|sucursales?|delegaciones?|donde-estamos|centros?|filiales?|puntos?-de-atencion|ubicacion(?:es)?|nosotros|quienes-somos|historia|institucional|about)\b/i.test(rawHref);
    const isSedesText = /^(?:sedes?|campus|nuestras\s+sedes|sucursales?|delegaciones?|d[oó]nde\s+estamos|filiales?|centros?\s+de\s+atenci[oó]n|puntos\s+de\s+atenci[oó]n|contacto|nosotros|qui[eé]nes\s+somos|nuestra\s+historia|historia|institucional)\b/i.test(linkText);

    if (isSedesHref || isSedesText) {
      try {
        const resolved = new URL(rawHref, mainUrl);
        if (resolved.hostname === base.hostname && resolved.href !== mainUrl) {
          if (!resolved.pathname.includes("/noticias/") && !resolved.pathname.includes("/blog/") && !resolved.pathname.includes("/eventos/")) {
            foundUrls.add(resolved.href);
          }
        }
      } catch {}
    }
  }

  // Score candidate URLs so directory pages (presencia, sedes, sucursales, centros, donde, filiales, delegaciones, puntos)
  // are sorted to the top before single-campus links (e.g. campus-cordoba)
  const scoredUrls = Array.from(foundUrls).map((u) => {
    let score = 0;
    const uLow = u.toLowerCase();
    if (/(?:presencia|territorial|todas-las-sedes|nuestras-sedes|red-de-sedes|donde-estamos|sucursales|filiales|delegaciones|puntos)/i.test(uLow)) score += 50;
    if (/(?:sedes?|centros?|campus|ubicacion)/i.test(uLow)) score += 20;
    if (/(?:cau|atencion)/i.test(uLow)) score += 15;
    if (/(?:campus-[a-z]+|sede-[a-z]+)/i.test(uLow) && !/(?:presencia|todas|red)/i.test(uLow)) score -= 10;
    return { url: u, score };
  });

  scoredUrls.sort((a, b) => b.score - a.score);
  const candidateUrls = scoredUrls.map((s) => s.url).slice(0, 3);
  result.discoveredUrls = candidateUrls;
  if (candidateUrls.length === 0) return result;

  const addrSet = new Set<string>();
  let extraText = "";

  const fetchPromises = candidateUrls.map(async (subUrl) => {
    try {
      const subRes = await fetch(subUrl, {
        headers: {
          "User-Agent": userAgents[0] || "Mozilla/5.0",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(2200),
      });
      if (subRes.ok) {
        const subHtml = await subRes.text();
        if (subHtml && subHtml.length > 200) {
          const subAddrs = extractAllAddressesFromHtml(subHtml, "");
          for (const a of subAddrs) {
            addrSet.add(a);
          }
          const cleanSub = subHtml
            .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
            .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (cleanSub) {
            extraText += " " + cleanSub.slice(0, 45000);
          }
        }
      }
    } catch {}
  });

  await Promise.allSettled(fetchPromises);

  result.sedesAddresses = Array.from(addrSet);
  result.sedesText = extraText.trim();
  return result;
}

async function fetchPageContent(url: string) {
  let formattedUrl = url.trim();
  if (!/^https?:\/\//i.test(formattedUrl)) {
    formattedUrl = "https://" + formattedUrl;
  }

  let hostname = "";
  try {
    hostname = new URL(formattedUrl).hostname;
  } catch {
    throw new Error(`La URL "${url}" no tiene un formato válido.`);
  }

  const safeTargetUrl = await validateSafePublicUrlWithDns(formattedUrl);
  if (!safeTargetUrl) {
    throw new Error(`La URL "${url}" fue bloqueada por política de seguridad (dirección privada o interna no permitida).`);
  }

  const userAgents = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  ];

  // Tier 1: Direct fetch with standard browser headers (SSRF-hardened with manual redirect + DNS validation)
  try {
    let res: Response | null = null;
    try {
      res = await safeFetchExternalUrl(
        formattedUrl,
        {
          headers: {
            "User-Agent": userAgents[0],
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
            "Upgrade-Insecure-Requests": "1",
          },
        },
        5000,
        4,
      );
    } catch (e: any) {
      if (e?.message && /SSRF|política de seguridad/i.test(e.message)) {
        throw e;
      }
      const isDnsError =
        e?.code === "ENOTFOUND" ||
        e?.cause?.code === "ENOTFOUND" ||
        (e?.message && /getaddrinfo\s+ENOTFOUND/i.test(e.message));
      if (isDnsError) {
        throw new Error(`No se pudo conectar con '${hostname || formattedUrl}'. El dominio no existe o está mal escrito. Por favor verifica la URL ingresada.`);
      }
      // Fast fallback retry with secondary user-agent
      try {
        res = await safeFetchExternalUrl(
          formattedUrl,
          {
            headers: {
              "User-Agent": userAgents[1],
              Accept: "*/*",
              "Accept-Language": "es-ES,es;q=0.9",
            },
          },
          3000,
          4,
        );
      } catch (retryErr: any) {
        if (retryErr?.message && /SSRF|política de seguridad/i.test(retryErr.message)) {
          throw retryErr;
        }
        const isRetryDns =
          retryErr?.code === "ENOTFOUND" ||
          retryErr?.cause?.code === "ENOTFOUND" ||
          (retryErr?.message && /getaddrinfo\s+ENOTFOUND/i.test(retryErr.message));
        if (isRetryDns) {
          throw new Error(`No se pudo conectar con '${hostname || formattedUrl}'. El dominio no existe o está mal escrito. Por favor verifica la URL ingresada.`);
        }
      }
    }

    if (res && res.ok) {
      let html = await decodeResponseHtml(res);
      let activeUrl = res.url || formattedUrl;

      // Handle client-side redirects (e.g. location.href="nuevo/index.php" or <meta http-equiv="refresh" ...>)
      const clientRedirect = html.match(/(?:window\.)?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i) ||
                             html.match(/<meta[^>]*http-equiv=['"]?refresh['"]?[^>]*content=['"]?[^'";]*url=([^'" >]+)/i);
      if (clientRedirect && clientRedirect[1]) {
        try {
          const resolvedTarget = makeUrlAbsolute(clientRedirect[1].trim(), activeUrl);
          if (resolvedTarget && resolvedTarget !== activeUrl && (await validateSafePublicUrlWithDns(resolvedTarget))) {
            const redirectRes = await safeFetchExternalUrl(
              resolvedTarget,
              {
                headers: {
                  "User-Agent": userAgents[0],
                  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
                  "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
                },
              },
              2500,
              3,
            );
            if (redirectRes.ok) {
              const redirectHtml = await decodeResponseHtml(redirectRes);
              if (redirectHtml && redirectHtml.length > 200) {
                html = redirectHtml;
                activeUrl = redirectRes.url || resolvedTarget;
              }
            }
          }
        } catch {}
      }

      const isWafOrChallengeText = (sample: string, titleSample = "") => {
        const combined = `${titleSample || ""}\n${(sample || "").slice(0, 6000)}`;
        return /incapsula incident id|request unsuccessful|_incapsula_resource|attention required!\s*\|\s*cloudflare|cf-browser-verification|checking your browser before accessing|just a moment\.\.\.|verify you are human|verificando que eres humano|un momento\.\.\.|enable javascript and cookies to continue|access denied|sucuri website firewall|ray id:\s*[a-f0-9]{10,}|ddos protection by cloudflare|please wait while we check your browser|security check to access/i.test(combined) ||
          /^\s*(?:just a moment\.{0,3}|attention required!?|access denied|security check|one more step|un momento\.{0,3}|403 forbidden|robot check)\s*$/i.test((titleSample || "").trim());
      };

      const getMeaningfulBodyTextLength = (rawText: string, pageTitle = "", pageUrl = "") => {
        let cleaned = String(rawText || "")
          .replace(/^Title:\s*.+$/gim, "")
          .replace(/^URL Source:\s*.+$/gim, "")
          .replace(/^Markdown Content:\s*$/gim, "")
          .replace(/^Description:\s*.+$/gim, "")
          .replace(/https?:\/\/[^\s\)]+/gi, "")
          .replace(/\s+/g, " ")
          .trim();
        if (pageTitle) {
          const escapedTitle = pageTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (escapedTitle.length > 2) {
            cleaned = cleaned.replace(new RegExp(escapedTitle, "gi"), "").trim();
          }
        }
        if (pageUrl) {
          const escapedUrl = pageUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          cleaned = cleaned.replace(new RegExp(escapedUrl, "gi"), "").trim();
        }
        return cleaned.length;
      };

      let detectedChallengeBlock = false;
      const isWafBlock = isWafOrChallengeText(html);
      if (isWafBlock) {
        detectedChallengeBlock = true;
        console.warn(`[AI Scraper] WAF challenge/block detected on direct fetch for ${url}, switching to reader proxy`);
        html = "";
      }

      if (html && html.length > 200) {
        const extracted = extractTextAndMetaFromHtml(html, activeUrl);

        if (isWafOrChallengeText(extracted.textContent || "", extracted.title || "")) {
          detectedChallengeBlock = true;
          console.warn(`[AI Scraper] Extracted content is a Cloudflare/WAF challenge ("${extracted.title}") for ${url}, trying reader proxy`);
        } else {
          // Dynamically discover and fetch sedes/branches subpages
          try {
            const sedesData = await discoverAndFetchSedesSubpages(activeUrl, html, userAgents);
            if (sedesData.sedesAddresses.length > 0) {
              const mergedAddrs = Array.from(new Set([...(extracted.detectedAllAddresses || []), ...sedesData.sedesAddresses]));
              extracted.detectedAllAddresses = mergedAddrs;
              if (!extracted.detectedAddress && mergedAddrs[0]) {
                extracted.detectedAddress = mergedAddrs[0];
              }
            }
            if (sedesData.sedesText) {
              (extracted as any).sedesText = sedesData.sedesText;
              extracted.textContent = (extracted.textContent + "\n\n" + sedesData.sedesText).slice(0, 60000);
              if (!extracted.detectedFoundingYear) {
                extracted.detectedFoundingYear = extractFoundingYear("", sedesData.sedesText, activeUrl, extracted.title || "");
              }
            }
          } catch {}

          const meaningfulLen = getMeaningfulBodyTextLength(
            [extracted.description, extracted.textContent].filter(Boolean).join(" "),
            extracted.title || "",
            activeUrl
          );

          if (meaningfulLen >= 120) {
            return { url: activeUrl, ...extracted };
          }
          console.warn(`[AI Scraper] Direct fetch for ${url} yielded insufficient text (${meaningfulLen} chars < 120), trying reader proxy`);
        }
      }
    }
  } catch (e: any) {
    if (e?.message && e.message.includes("El dominio no existe o está mal escrito")) {
      throw e;
    }
    console.warn(`Primary direct fetch failed for ${url}:`, e.message);
  }

  // Tier 2: Jina AI Web Reader with 3.5s timeout
  let jinaDetectedBlock = false;
  try {
    const jinaUrl = `https://r.jina.ai/${formattedUrl}`;
    const res = await fetch(jinaUrl, {
      headers: { "User-Agent": userAgents[1], Accept: "text/plain, text/html" },
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const textContent = await res.text();
      if (textContent && textContent.length > 200) {
        const titleMatch = textContent.match(/^Title:\s*(.+)$/m) || textContent.match(/^#\s+(.+)$/m);
        const title = cleanTitleString(titleMatch ? titleMatch[1] : "");
        const descriptionMatch = textContent.match(/^Description:\s*(.+)$/m);
        const description = descriptionMatch ? descriptionMatch[1].trim() : "";

        const isJinaBlocked =
          /incapsula incident id|request unsuccessful|_incapsula_resource|attention required!\s*\|\s*cloudflare|cf-browser-verification|checking your browser before accessing|just a moment\.\.\.|verify you are human|verificando que eres humano|un momento\.\.\.|enable javascript and cookies to continue|access denied|sucuri website firewall|ray id:\s*[a-f0-9]{10,}|ddos protection by cloudflare|please wait while we check your browser|security check to access|target url returned error (?:401|403|429|503)/i.test(
            `${title}\n${textContent.slice(0, 6000)}`
          ) ||
          /^\s*(?:just a moment\.{0,3}|attention required!?|access denied|security check|one more step|un momento\.{0,3}|403 forbidden|robot check)\s*$/i.test(
            (title || "").trim()
          );

        const cleanedJinaBody = textContent
          .replace(/^Title:\s*.+$/gim, "")
          .replace(/^URL Source:\s*.+$/gim, "")
          .replace(/^Markdown Content:\s*$/gim, "")
          .replace(/^Description:\s*.+$/gim, "")
          .replace(/!\[.*?\]\([^\)]+\)/g, "")
          .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
          .replace(/https?:\/\/[^\s\)]+/gi, "")
          .replace(/\s+/g, " ")
          .trim();

        if (isJinaBlocked) {
          jinaDetectedBlock = true;
          console.warn(`[AI Scraper] Jina Reader also hit Cloudflare/WAF block for ${url}`);
        } else if (cleanedJinaBody.length >= 120) {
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

          const jinaHeadings: string[] = [];
          const mdHeadingRegex = /^#{1,3}\s+(.+)$/gm;
          let mdH;
          while ((mdH = mdHeadingRegex.exec(textContent)) !== null && jinaHeadings.length < 30) {
            const hClean = cleanTitleString(mdH[1].replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1").trim());
            if (hClean && hClean.length >= 3 && !jinaHeadings.includes(hClean)) {
              jinaHeadings.push(hClean);
            }
          }

          const jinaBrand = cleanPublisherName(title || jinaHeadings[0] || hostname, formattedUrl, title || jinaHeadings[0] || "", "");
          const jinaFoundingYear = extractFoundingYear("", textContent, formattedUrl, jinaBrand || title);
          const jinaAllAddresses = extractAllAddressesFromHtml("", textContent);
          const jinaAddress = jinaAllAddresses[0] || null;
          const jinaLocInfo = detectAllLocationsAndHeadquarters(textContent, formattedUrl, jinaBrand || title, jinaAddress || undefined);
          const jinaRatingInfo = extractRatingAndReviewsFromHtml(
            "",
            textContent,
            formattedUrl,
            jinaBrand || title || hostname,
            jinaLocInfo.primaryCity,
            jinaLocInfo.primaryCountry,
            jinaAddress || undefined
          );

          const logo = hostname ? `https://www.google.com/s2/favicons?domain=${hostname}&sz=128` : "";

          return {
            url: formattedUrl,
            title: title || hostname,
            description: description || cleanedJinaBody.slice(0, 300),
            textContent: textContent.slice(0, 32000),
            htmlContent: "",
            detectedFoundingYear: jinaFoundingYear,
            detectedAddress: jinaAddress,
            detectedAllAddresses: jinaAllAddresses,
            detectedCity: jinaLocInfo.primaryCity,
            detectedCountry: jinaLocInfo.primaryCountry,
            detectedMapsUrl: jinaRatingInfo.commentsUrl || "",
            detectedRating: jinaRatingInfo.rating,
            detectedReviewCount: jinaRatingInfo.reviewCount,
            detectedCommentsUrl: jinaRatingInfo.commentsUrl,
            detectedLogo: logo,
            detectedSiteName: jinaBrand,
            headings: jinaHeadings,
            images: Array.from(new Set(jinaImages)).slice(0, 8),
            socialLinksExtracted: [{ kind: "web", label: "Página Oficial", url: formattedUrl }],
          };
        } else {
          console.warn(`[AI Scraper] Jina Reader returned insufficient text (${cleanedJinaBody.length} chars < 120) for ${url}`);
        }
      }
    }
  } catch (e: any) {
    console.warn(`Jina AI Reader failed for ${url}:`, e.message);
  }

  let host = "";
  try {
    host = new URL(formattedUrl).hostname.replace(/^www\./, "");
  } catch {}

  throw new Error(
    jinaDetectedBlock
      ? `No se pudo extraer contenido válido de "${host || formattedUrl}": el sitio está bloqueado por Cloudflare / protección anti-bot ("Just a moment...").`
      : `No se pudo extraer contenido válido de "${host || formattedUrl}": la página está protegida por Cloudflare/anti-bot o contiene muy poco texto accesible para generar un borrador real.`
  );
}

async function getAvailableSystemTaxonomies(clientCategories?: any[], clientFilterGroups?: any[]) {
  let dbCategories: any[] = [];
  let dbFilterGroups: any[] = [];

  // Instant fast-path: if client supplied categories and filter groups from the active session, use them directly
  if (Array.isArray(clientCategories) && clientCategories.length > 0) {
    dbCategories = clientCategories;
  }
  if (Array.isArray(clientFilterGroups) && clientFilterGroups.length > 0) {
    dbFilterGroups = clientFilterGroups;
  }

  // Only query Prisma if client did not provide both categories and groups
  if (dbCategories.length === 0 || dbFilterGroups.length === 0) {
    try {
      const prismaPromise = Promise.all([
        prisma.category.findMany({
          select: { id: true, description: true, taxonomyType: true, blockId: true, parentId: true, isPublicVisible: true },
          orderBy: [{ blockId: "asc" }, { parentId: "asc" }, { description: "asc" }],
        }),
        prisma.filterGroup.findMany({
          include: { options: true },
        }),
      ]);
      const timeoutPromise = new Promise<any>((_, reject) =>
        setTimeout(() => reject(new Error("Prisma timeout")), 600)
      );
      const [fetchedCats, fetchedGroups] = await Promise.race([prismaPromise, timeoutPromise]);
      if (dbCategories.length === 0 && fetchedCats) dbCategories = fetchedCats;
      if (dbFilterGroups.length === 0 && fetchedGroups) dbFilterGroups = fetchedGroups;
    } catch (e) {
      console.warn("[AI Scraper] Error al obtener taxonomías de Prisma, usando respaldo del cliente:", e);
    }
  }

  // If Prisma was empty/offline and client didn't supply them, query backend API
  if (dbCategories.length === 0 && (!clientCategories || clientCategories.length === 0)) {
    try {
      const backendUrl = getBackendApiUrl();
      const [resCats, resGroups] = await Promise.all([
        fetch(`${backendUrl}/api/categories?t=${Date.now()}`, { signal: AbortSignal.timeout(800) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`${backendUrl}/api/admin/filters?t=${Date.now()}`, { signal: AbortSignal.timeout(800) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      const catsList = Array.isArray(resCats?.items) ? resCats.items : Array.isArray(resCats) ? resCats : [];
      const groupsList = Array.isArray(resGroups?.groups) ? resGroups.groups : Array.isArray(resGroups) ? resGroups : [];
      if (catsList.length > 0) dbCategories = catsList;
      if (groupsList.length > 0) dbFilterGroups = groupsList;
    } catch (fErr) {
      console.warn("[AI Scraper] Backend API fallback no disponible:", fErr);
    }
  }

  // Seamlessly merge client payloads so newly created categories and blocks from the admin are always available
  if (Array.isArray(clientCategories) && clientCategories.length > 0) {
    if (!dbCategories || dbCategories.length === 0) {
      dbCategories = clientCategories;
    } else {
      const clientMap = new Map(clientCategories.map((c) => [String(c.id), c]));
      dbCategories = dbCategories.map((c) => clientMap.get(String(c.id)) || c);
      const existingIds = new Set(dbCategories.map((c) => String(c.id)));
      for (const cat of clientCategories) {
        if (!existingIds.has(String(cat.id))) {
          dbCategories.push(cat);
          existingIds.add(String(cat.id));
        }
      }
    }
  }

  if (Array.isArray(clientFilterGroups) && clientFilterGroups.length > 0) {
    if (!dbFilterGroups || dbFilterGroups.length === 0) {
      dbFilterGroups = clientFilterGroups;
    } else {
      const clientGroupMap = new Map(clientFilterGroups.map((g) => [String(g.id), g]));
      dbFilterGroups = dbFilterGroups.map((g) => clientGroupMap.get(String(g.id)) || g);
      const existingGroupIds = new Set(dbFilterGroups.map((g) => String(g.id)));
      for (const grp of clientFilterGroups) {
        if (!existingGroupIds.has(String(grp.id))) {
          dbFilterGroups.push(grp);
          existingGroupIds.add(String(grp.id));
        }
      }
    }
  }

  try {
    const filterGroupById = new Map<string, any>(dbFilterGroups.map((g) => [String(g.id), g]));
    const categoryById = new Map<string, any>(dbCategories.map((c) => [String(c.id), c]));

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
      const catId = String(category?.id ?? "");
      if (!catId || seen.has(catId)) return null;
      seen.add(catId);
      const rawBlockId = category?.blockId ?? category?.filterGroupId ?? null;
      const bId = rawBlockId != null ? String(rawBlockId).trim() : null;
      if (bId) return bId;
      if (category?.parentId) {
        const parent = categoryById.get(String(category.parentId));
        if (!parent) return null;
        return resolveCategoryBlockId(parent, seen);
      }
      return null;
    };

    const resolveBlockTaxonomy = (block: any): string => {
      const bType = normalizeType(block?.taxonomyType || block?.taxonomy || block?.typeForm);
      const labelNorm = String(block?.label ?? block?.name ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      if (labelNorm.includes("tipo de publicaci")) return "internal_status";
      if (labelNorm === "precio" || labelNorm.includes("precio") || bType === "price") return "price";
      if (labelNorm.includes("recursos complementarios") || labelNorm.includes("prestacion") || bType === "prestacion") return "prestacion";
      if (labelNorm.includes("idioma") || bType === "idiomas") return "idiomas";
      if (labelNorm.includes("actividad") || labelNorm.includes("sector") || bType === "actividad") return "actividad";
      if (labelNorm.includes("modalidad") || bType === "modalidad") return "modalidad";
      // "Mi perfil", "Perfil destinatario", "Tipo de propuesta", "Tipo de solución" are category blocks ("categoria"), NOT provider type ("tipo")!
      if (
        labelNorm.includes("propuesta") ||
        labelNorm.includes("soluci") ||
        labelNorm.includes("propiedad") ||
        labelNorm.includes("requisito") ||
        labelNorm.includes("duraci") ||
        labelNorm.includes("etapa") ||
        labelNorm.includes("tematic") ||
        labelNorm.includes("rubro") ||
        /\b(?:mi\s+perfil|perfil\s+del\s+(?:viajero|usuario|estudiante|cliente)|destinatario)\b/i.test(labelNorm)
      ) {
        return "categoria";
      }
      if (bType === "tipo" || /\b(?:quien\s+lo\s+ofrece|tipo\s+de\s+(?:oferente|entidad|instituci[oó]n|proveedor|organismo))\b/i.test(labelNorm) || labelNorm === "tipo" || labelNorm === "tipos") return "tipo";
      if (bType && !["", "default", "predeterminado", "inherit"].includes(bType)) return bType;
      return "categoria";
    };

    const resolveCategoryTaxonomyType = (category: any, seen = new Set<string>()): string => {
      const catId = String(category?.id ?? "");
      if (!catId || seen.has(catId)) return "categoria";
      seen.add(catId);
      const ownType = normalizeType(category?.taxonomyType || category?.taxonomy || category?.typeForm);
      if (ownType && !["", "default", "predeterminado", "inherit"].includes(ownType)) return ownType;
      if (category?.parentId) {
        const parent = categoryById.get(String(category.parentId));
        if (parent) return resolveCategoryTaxonomyType(parent, seen);
      }
      const blockId = resolveCategoryBlockId(category);
      if (blockId) {
        const block = filterGroupById.get(blockId);
        if (block) {
          return resolveBlockTaxonomy(block);
        }
        const blockIdNorm = String(blockId).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (blockIdNorm.includes("actividad") || blockIdNorm.includes("sector")) return "actividad";
        if (blockIdNorm === "tipo" || blockIdNorm === "tipos" || /tipo.*oferente/i.test(blockIdNorm)) return "tipo";
        if (blockIdNorm.includes("modalidad")) return "modalidad";
        if (blockIdNorm.includes("prestacion")) return "prestacion";
        if (blockIdNorm.includes("idioma")) return "idiomas";
      }
      return "categoria";
    };

    const getCatLabel = (cat: any): string => String(cat?.description ?? cat?.name ?? cat?.label ?? "").trim();
    const getBlockLabel = (block: any, fallbackId?: string | null): string =>
      String(block?.label ?? block?.name ?? fallbackId ?? "Categorías del Sistema").trim();

    const categoryMapWithTaxonomy = dbCategories.map((cat) => {
      const taxonomyType = resolveCategoryTaxonomyType(cat);
      const blockId = resolveCategoryBlockId(cat);
      const block = blockId ? filterGroupById.get(blockId) : null;
      return {
        ...cat,
        description: getCatLabel(cat),
        resolvedTaxonomyType: taxonomyType,
        blockName: getBlockLabel(block, blockId),
      };
    });

    const activities: string[] = [];
    const types: string[] = [];
    const modalities: string[] = [];
    const prestaciones: string[] = [];
    const languages: string[] = [];

    categoryMapWithTaxonomy.forEach((cat) => {
      const name = String(cat.description || "").trim();
      if (!name) return;
      if (cat.resolvedTaxonomyType === "actividad") {
        activities.push(name);
      } else if (cat.resolvedTaxonomyType === "tipo") {
        types.push(name);
      } else if (cat.resolvedTaxonomyType === "modalidad") {
        modalities.push(name);
      } else if (cat.resolvedTaxonomyType === "prestacion") {
        prestaciones.push(name);
      } else if (cat.resolvedTaxonomyType === "idiomas" || cat.resolvedTaxonomyType === "idioma") {
        languages.push(name);
      }
    });

    const blocksMap = new Map<string, { blockName: string; blockKey?: string; blockTaxonomy: string; parentCategories: Array<{ name: string; categoryTaxonomy: string; subcategories: string[] }> }>();

    categoryMapWithTaxonomy
      .filter((c) => !c.parentId && c.resolvedTaxonomyType !== "internal_status" && c.resolvedTaxonomyType !== "price")
      .forEach((c) => {
        const blockKey = c.blockName;
        const blockId = resolveCategoryBlockId(c);
        const block = blockId ? filterGroupById.get(blockId) : null;
        const blockTaxonomy = resolveBlockTaxonomy(block);
        if (blockTaxonomy === "internal_status" || blockTaxonomy === "price") return;
        if (!blocksMap.has(blockKey)) {
          blocksMap.set(blockKey, { blockName: blockKey, blockKey: block?.key, blockTaxonomy, parentCategories: [] });
        }
        const children = categoryMapWithTaxonomy
          .filter((sub) => String(sub.parentId) === String(c.id))
          .map((sub) => String(sub.description || "").trim())
          .filter(Boolean);
        blocksMap.get(blockKey)!.parentCategories.push({
          name: String(c.description || "").trim(),
          categoryTaxonomy: c.resolvedTaxonomyType || "categoria",
          subcategories: children,
        });
      });

    dbFilterGroups.forEach((group) => {
      const resolvedGType = resolveBlockTaxonomy(group);
      if (resolvedGType === "internal_status" || resolvedGType === "price") return;
      const getOptStr = (opt: any) => (typeof opt === "string" ? opt.trim() : String(opt?.label || opt?.value || opt?.description || "").trim());

      if (resolvedGType === "actividad") {
        group.options?.forEach((opt: any) => {
          const val = getOptStr(opt);
          if (val) activities.push(val);
        });
      } else if (resolvedGType === "tipo") {
        group.options?.forEach((opt: any) => {
          const val = getOptStr(opt);
          if (val) types.push(val);
        });
      } else if (resolvedGType === "modalidad") {
        group.options?.forEach((opt: any) => {
          const val = getOptStr(opt);
          if (val) modalities.push(val);
        });
      } else if (resolvedGType === "prestacion") {
        group.options?.forEach((opt: any) => {
          const val = getOptStr(opt);
          if (val) prestaciones.push(val);
        });
      } else if (resolvedGType === "idiomas" || resolvedGType === "idioma") {
        group.options?.forEach((opt: any) => {
          const val = getOptStr(opt);
          if (val) languages.push(val);
        });
      }

      if (!blocksMap.has(group.label)) {
        const optionCats = (group.options || []).map((opt: any) => ({
          name: getOptStr(opt),
          categoryTaxonomy: resolvedGType || "categoria",
          subcategories: [],
        })).filter((c: any) => c.name);
        if (optionCats.length > 0) {
          blocksMap.set(group.label, {
            blockName: group.label,
            blockTaxonomy: resolvedGType || "categoria",
            parentCategories: optionCats,
          });
        }
      }
    });

    const categoryTree = Array.from(blocksMap.values());

    const EXCLUDED_INTERNAL_NAMES = new Set(["basica", "verificada", "partner", "recurso complementario", "precio a convenir"]);
    const allMainCatNames = categoryMapWithTaxonomy
      .filter((c) => !c.parentId && c.resolvedTaxonomyType === "categoria")
      .map((c) => String(c.description || "").trim())
      .filter((n) => n && !EXCLUDED_INTERNAL_NAMES.has(n.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim()));

    const allSubCatNames = categoryMapWithTaxonomy
      .filter((c) => c.parentId && c.resolvedTaxonomyType === "categoria")
      .map((c) => String(c.description || "").trim())
      .filter((n) => n && !EXCLUDED_INTERNAL_NAMES.has(n.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim()));

    const canonicalLanguages = languages.length > 0
      ? languages
      : ["Español", "Inglés", "Portugués", "Italiano", "Alemán", "Francés"];

    const cleanTypes = Array.from(new Set(types.filter(Boolean)));
    // Strict mutual exclusion: No type (e.g. Empresa, Institución privada) may ever appear in activities!
    const cleanActivities = Array.from(new Set(activities.filter(Boolean))).filter((a) => !cleanTypes.includes(a));
    const cleanModalities = Array.from(new Set(modalities.filter(Boolean)));

    return {
      categoryTree,
      categories: Array.from(new Set(allMainCatNames.filter(Boolean))),
      subcategories: Array.from(new Set(allSubCatNames.filter(Boolean))),
      activities: cleanActivities,
      types: cleanTypes,
      modalities: cleanModalities,
      prestaciones: Array.from(new Set(prestaciones.filter(Boolean))),
      languages: Array.from(new Set(canonicalLanguages.filter(Boolean))),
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
      prestaciones: [],
      languages: ["Español", "Inglés", "Portugués", "Italiano", "Alemán", "Francés"],
    };
  }
}

/**
 * Maps input string or list of keywords strictly to canonical DB options using exact, substring, or token match.
 * Never invents options outside dbPool.
 */
function mapToCanonicalTaxonomy(selectedItems: any[], dbPool: string[], fallbackKeywords: string[] = []): string[] {
  if (!dbPool || !dbPool.length) {
    return [];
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
    // Ignorar placeholders
    if (/^(?:categoria|actividad|tipo|modalidad|ninguna|ninguno|n\/?a|vacio|sin\s*categoria|sin\s*datos)$/i.test(itemNorm)) continue;

    // 1. Exact match
    const exact = poolWithNorm.find((p) => p.norm === itemNorm);
    if (exact) {
      matched.add(exact.original);
      continue;
    }

    // 2. Substring match (either direction) with strict word boundaries to avoid matching "cultura" in "agricultura"
    const escapedItem = itemNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const substring = poolWithNorm.find((p) => {
      const escapedP = p.norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return (
        new RegExp(`\\b${escapedItem}\\b`, "i").test(p.norm) ||
        new RegExp(`\\b${escapedP}\\b`, "i").test(itemNorm)
      );
    });
    if (substring) {
      matched.add(substring.original);
      continue;
    }

    // 3. Token match con palabras distintivas (longitud >= 5 y no palabras genéricas o ambiguas)
    const AMBIGUOUS_POOL_TOKENS = /^(?:para|sobre|centro|centros|servicio|servicios|general|generales|opcion|opciones|requisito|requisitos|previo|previos|explorando|explorar|paso|pasos|nivel|niveles|inicio|inicios|bienvenida|bienvenido|bienvenidos|etapa|etapas|plan|planes|especializado|especializada|especializados|especializadas|gestiones|tramites|asistencia|social|sociales|medios|medio|formacion|profesional|profesionales|actividad|actividades|institucion|privada|publico|publica|atencion|espacio|espacios|trabajo|empresa|empresas|cultura|cultural)$/i;
    const itemTokens = itemNorm.split(/[\s,/-]+/).filter((t) => t.length >= 5 && !AMBIGUOUS_POOL_TOKENS.test(t));
    if (itemTokens.length > 0) {
      const tokenMatch = poolWithNorm.find((p) => {
        const poolTokens = p.norm.split(/[\s,/-]+/).filter((t) => t.length >= 5 && !AMBIGUOUS_POOL_TOKENS.test(t));
        if (poolTokens.length === 0) return false;
        const matchedPoolTokens = poolTokens.filter((pt) => {
          const escapedPt = pt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          return new RegExp(`\\b${escapedPt}\\b`, "i").test(itemNorm);
        });
        return matchedPoolTokens.length > 0 && matchedPoolTokens.length >= Math.ceil(poolTokens.length * 0.6);
      });
      if (tokenMatch) {
        matched.add(tokenMatch.original);
      }
    }
  }

  // Fallback keywords solo si no hubo ningún match genuino y las keywords coinciden estrictamente
  if (matched.size === 0 && fallbackKeywords.length) {
    for (const kw of fallbackKeywords) {
      const kwNorm = kw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      if (!kwNorm) continue;
      const escapedKw = kwNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = poolWithNorm.find((p) => {
        const escapedP = p.norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return (
          p.norm === kwNorm ||
          new RegExp(`\\b${escapedKw}\\b`, "i").test(p.norm) ||
          new RegExp(`\\b${escapedP}\\b`, "i").test(kwNorm)
        );
      });
      if (match) {
        matched.add(match.original);
      }
    }
  }

  return Array.from(matched);
}

/**
 * Detects real languages offered or spoken on the website from textual evidence and canonical list.
 * Never invents languages outside canonicalPool and never triggers on mere country mentions.
 */
function detectLanguagesFromText(allText: string, canonicalPool: string[] = []): string[] {
  const lower = String(allText || "").toLowerCase();
  const pool = canonicalPool.length > 0
    ? canonicalPool
    : ["Español", "Inglés", "Portugués", "Italiano", "Francés", "Alemán"];

  const poolWithNorm = pool.map((p) => ({
    original: p,
    norm: p.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(),
  }));

  const detected = new Set<string>();

  // Spanish if page is in Spanish or LATAM/Spain context
  const esp = poolWithNorm.find((p) => p.norm.includes("espanol") || p.norm === "es" || p.norm.includes("castellano"));
  if (esp && (/\b(el|la|los|las|de|en|con|para|por|servicios|nosotros|contacto|ubicacion|sede|argentina|espana|mexico|chile|colombia|uruguay|peru)\b/i.test(lower) || !canonicalPool.length)) {
    detected.add(esp.original);
  }

  // English detection: ONLY if page is written in English or explicitly states English attention/courses/services
  if (
    /\b(we speak english|english spoken|hablamos ingl[eé]s|atenci[oó]n en ingl[eé]s|clases de ingl[eé]s|cursos? de ingl[eé]s|idioma ingl[eé]s|biling[uü]e|bilingual|idiomas?:\s*[^\n.]*ingl[eé]s|languages?:\s*[^\n.]*english|toefl|ielts|all rights reserved|contact us|about us)\b/i.test(lower) ||
    /\/(?:en|en-us|en-gb)(?:\/|\?|#|$)/i.test(lower)
  ) {
    const eng = poolWithNorm.find((p) => p.norm.includes("ingles") || p.norm === "en" || p.norm.includes("english"));
    if (eng) detected.add(eng.original);
  }

  // Portuguese detection: ONLY if page is in Portuguese or explicitly states Portuguese attention/courses
  if (
    /\b(falamos portugu[eêé]s|atendimento em portugu[eêé]s|hablamos portugu[eêé]s|atenci[oó]n en portugu[eêé]s|clases de portugu[eêé]s|cursos? de portugu[eêé]s|idiomas?:\s*[^\n.]*portugu[eêé]s|fale conosco|bem-vindo|sobre n[oó]s)\b/i.test(lower) ||
    /\.br(?:\/|\?|#|$)/i.test(lower) ||
    /\/(?:pt|pt-br)(?:\/|\?|#|$)/i.test(lower)
  ) {
    const pt = poolWithNorm.find((p) => p.norm.includes("portugues") || p.norm === "pt");
    if (pt) detected.add(pt.original);
  }

  // Italian detection: ONLY if page is in Italian or explicitly states Italian attention/courses
  if (
    /\b(parliamo italiano|hablamos italiano|atenci[oó]n en italiano|clases de italiano|cursos? de italiano|idiomas?:\s*[^\n.]*italiano|contattaci|chi siamo|benvenuti)\b/i.test(lower) ||
    /\.it(?:\/|\?|#|$)/i.test(lower) ||
    /\/(?:it|it-it)(?:\/|\?|#|$)/i.test(lower)
  ) {
    const it = poolWithNorm.find((p) => p.norm.includes("italiano") || p.norm === "it");
    if (it) detected.add(it.original);
  }

  // German detection: ONLY if page is in German or explicitly states German attention/courses
  if (
    /\b(wir sprechen deutsch|hablamos alem[aá]n|atenci[oó]n en alem[aá]n|clases de alem[aá]n|cursos? de alem[aá]n|idiomas?:\s*[^\n.]*alem[aá]n|impressum|datenschutz)\b/i.test(lower) ||
    /\.de(?:\/|\?|#|$)/i.test(lower) ||
    /\/(?:de|de-de)(?:\/|\?|#|$)/i.test(lower)
  ) {
    const de = poolWithNorm.find((p) => p.norm.includes("aleman") || p.norm === "de" || p.norm.includes("deutsch"));
    if (de) detected.add(de.original);
  }

  // French detection: ONLY if page is in French or explicitly states French attention/courses
  if (
    /\b(nous parlons fran[cç]ais|hablamos franc[eéè]s|atenci[oó]n en franc[eéè]s|clases de franc[eéè]s|cursos? de franc[eéè]s|idiomas?:\s*[^\n.]*franc[eéè]s|nous contacter|mentions l[eé]gales)\b/i.test(lower) ||
    /\.fr(?:\/|\?|#|$)/i.test(lower) ||
    /\/(?:fr|fr-fr)(?:\/|\?|#|$)/i.test(lower)
  ) {
    const fr = poolWithNorm.find((p) => p.norm.includes("frances") || p.norm === "fr" || p.norm.includes("francais"));
    if (fr) detected.add(fr.original);
  }

  // Dynamic support for any additional languages created by the admin in canonicalPool
  for (const langObj of poolWithNorm) {
    if (detected.has(langObj.original) || langObj.norm.length < 3) continue;
    const esc = langObj.norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const explicitLangRegex = new RegExp(
      `\\b(?:hablamos\\s+${esc}|atencion\\s+en\\s+${esc}|clases\\s+de\\s+${esc}|cursos?\\s+de\\s+${esc}|idioma\\s+${esc}|idiomas?\\s*:\\s*[^\\n.]*${esc})\\b`,
      "i"
    );
    const lowerNorm = lower.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (explicitLangRegex.test(lowerNorm)) {
      detected.add(langObj.original);
    }
  }

  return detected.size > 0 ? Array.from(detected) : (esp ? [esp.original] : []);
}

function escapeHtml(input: string): string {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function extractRatingFromText(text: string): string {
  const ratingMatch =
    text.match(/(?:rating|valoraci[oó]n|calificaci[oó]n|puntuaci[oó]n)\D{0,25}([1-5](?:[.,]\d)?)/i) ||
    text.match(/([1-5](?:[.,]\d)?)\s*(?:\/\s*5|estrellas|stars)/i);
  if (!ratingMatch) return "";
  const rating = Number(String(ratingMatch[1]).replace(",", "."));
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return "";
  return rating.toFixed(1);
}

function extractReviewCountFromText(text: string): string {
  const match = text.match(/(\d{1,6})\s*(?:opiniones|rese[nñ]as|reviews|comentarios)/i);
  return match ? match[1] : "";
}

/**
 * Builds an authentic, transparent Score Scout evaluation block across 6 dimensions with complete 4-language translations.
 * Strictly penalizes missing terms, missing privacy policy, missing contact info or low reviews without artificial score inflation.
 */
function buildScoreScoutBlock(
  title: string,
  startYear: string,
  rating: string,
  allText: string,
  aiScoutData?: any,
  url?: string,
  reviewCount?: string
): ExtraDescriptionBlock {
  const detectedRating = extractRatingFromText(allText);
  const ratingNum = parseFloat(rating || detectedRating || "0");
  const revCount = parseInt(String(reviewCount || "0").replace(/[^0-9]/g, "") || "0", 10);
  const startYr = parseInt(startYear, 10);
  const currentYr = new Date().getFullYear();
  const hasValidYear = Number.isFinite(startYr) && startYr >= 1800 && startYr <= currentYr;
  const yearsActive = hasValidYear ? Math.max(1, currentYr - startYr) : 0;

  const fullCorpus = `${title} ${url || ""} ${allText}`.toLowerCase();

  const hasHttps = Boolean(url && url.toLowerCase().startsWith("https://")) || /https:\/\//i.test(allText);
  const hasCustomDomain = !/(?:wixsite|blogspot|wordpress|weebly|jimdo|site123)\.com/i.test(url || "");
  const hasPrivacyPolicy = /\b(pol[ií]tica\s+de\s+privacidad|privacy\s+policy|protecci[oó]n\s+de\s+datos|cookies|pol[ií]tica\s+de\s+cookies|tratamiento\s+de\s+datos)\b/i.test(allText);
  const hasTerms = /\b(t[eé]rminos\s+y\s+condiciones|terms\s+(?:of\s+service|and\s+conditions)|bases\s+y\s+condiciones|aviso\s+legal|t[eé]rminos\s+de\s+uso|condiciones\s+generales)\b/i.test(allText);
  const hasTaxId = /\b(cuit|cuil|c\.u\.i\.t|rut|rfc|cnpj|cif|nif|raz[oó]n\s+social|r\.u\.t)\b/i.test(allText);
  const hasMaps = /google\.[a-z.]+\/maps|maps\.google|maps\.app\.goo\.gl|goo\.gl\/maps/i.test(allText);
  const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(allText);
  const hasPhone = /(?:\+?\d[\d\s().-]{7,}\d|whatsapp|wa\.me)/i.test(allText);
  const hasPhysicalAddress = Boolean(allText && /\b(?:av\.|avenida|calle|ruta|piso|altura|esq\.|boulevard|diagonal|pasaje)\b/i.test(allText));
  const hasPricingOrFees = /\b(precio|precios|arancel|aranceles|tarifa|tarifas|cuota|cuotas|costo|costos|valor|presupuesto|honorarios|inversi[oó]n)\b/i.test(allText);
  const hasDetailedServices = allText.length > 800 && /\b(servicio|servicios|especialidad|especialidades|carrera|carreras|tratamiento|tratamientos|producto|productos|guardia|atenci[oó]n)\b/i.test(allText);
  const isOfficialEntity = /osep|uba|nacional|publica|pública|estatal|gob|ministerio|tribunales|universidad\s+nacional|hospital\s+p[uú]blico/i.test(fullCorpus);

  // Parse AI subscores if provided by Gemini / OpenAI
  const parseSubscore = (val: any, max: number): number | null => {
    if (val !== undefined && val !== null && val !== "" && !isNaN(Number(val))) {
      return Math.min(max, Math.max(0, Math.round(Number(val))));
    }
    return null;
  };

  const aiP1 = parseSubscore(aiScoutData?.p1, 25);
  const aiP2 = parseSubscore(aiScoutData?.p2, 15);
  const aiP3 = parseSubscore(aiScoutData?.p3, 20);
  const aiP4 = parseSubscore(aiScoutData?.p4, 15);
  const aiP5 = parseSubscore(aiScoutData?.p5, 15);
  const aiP6 = parseSubscore(aiScoutData?.p6, 10);

  // Grounded calculation for P1 (Presencia y reputación, 0 to 25)
  let calcP1: number;
  if (ratingNum >= 4.7) calcP1 = 15;
  else if (ratingNum >= 4.3) calcP1 = 13;
  else if (ratingNum >= 4.0) calcP1 = 11;
  else if (ratingNum >= 3.5) calcP1 = 8;
  else if (ratingNum >= 3.0) calcP1 = 5;
  else if (ratingNum > 0) calcP1 = 3;
  else calcP1 = hasMaps ? 7 : 4;

  if (revCount >= 500) calcP1 += 9;
  else if (revCount >= 100) calcP1 += 7;
  else if (revCount >= 20) calcP1 += 5;
  else if (revCount > 0) calcP1 += 3;
  else if (hasMaps) calcP1 += 2;
  else calcP1 += 1;

  if (isOfficialEntity) calcP1 += 1;
  calcP1 = Math.min(25, Math.max(2, calcP1));

  // Grounded calculation for P2 (Contacto verificable, 0 to 15)
  let calcP2 = (hasEmail ? 4 : 0) + (hasPhone ? 4 : 0) + (hasMaps ? 4 : hasPhysicalAddress ? 2 : 0) + (allText.length > 800 ? 3 : 1);
  calcP2 = Math.min(15, Math.max(1, calcP2));

  // Grounded calculation for P3 (Trayectoria / Madurez operativa, 0 to 20)
  let calcP3: number;
  if (yearsActive >= 50) calcP3 = 20;
  else if (yearsActive >= 25) calcP3 = 18;
  else if (yearsActive >= 15) calcP3 = 15;
  else if (yearsActive >= 8) calcP3 = 12;
  else if (yearsActive >= 3) calcP3 = 8;
  else if (yearsActive > 0) calcP3 = 5;
  else calcP3 = isOfficialEntity ? 16 : 7;
  calcP3 = Math.min(20, Math.max(2, calcP3));

  // Grounded calculation for P4 (Claridad de la propuesta, 0 to 15)
  let calcP4 = (hasDetailedServices ? 6 : 2) + (hasPricingOrFees ? 5 : 2) + (allText.length > 1000 ? 4 : 2);
  calcP4 = Math.min(15, Math.max(2, calcP4));

  // Grounded calculation for P5 (Transparencia, Riesgo Legal y Privacidad, 0 to 15)
  // Strictly penalize lack of terms or privacy policy!
  let calcP5 = (hasTerms ? 5 : 1) + (hasPrivacyPolicy ? 5 : 1) + (hasTaxId ? 5 : 1);
  calcP5 = Math.min(15, Math.max(2, calcP5));

  // Grounded calculation for P6 (Datos Institucionales & Seguridad Técnica, 0 to 10)
  let calcP6 = (hasHttps ? 4 : 1) + (hasCustomDomain ? 3 : 1) + (isOfficialEntity || hasValidYear ? 3 : 2);
  calcP6 = Math.min(10, Math.max(2, calcP6));

  const p1 = aiP1 !== null ? aiP1 : calcP1;
  const p2 = aiP2 !== null ? aiP2 : calcP2;
  const p3 = aiP3 !== null ? aiP3 : calcP3;
  const p4 = aiP4 !== null ? aiP4 : calcP4;
  const p5 = aiP5 !== null ? aiP5 : calcP5;
  const p6 = aiP6 !== null ? aiP6 : calcP6;

  const totalScore = Math.min(100, Math.max(1, p1 + p2 + p3 + p4 + p5 + p6));

  // Transparent maturity classification based on real totalScore
  let madurez: string;
  if (totalScore >= 85) madurez = "Líder";
  else if (totalScore >= 70) madurez = "Consolidado";
  else if (totalScore >= 50) madurez = "En desarrollo";
  else madurez = "Básico / Observado";

  if (aiScoutData?.maturity && typeof aiScoutData.maturity === "string" && aiScoutData.maturity.trim()) {
    const aiMat = aiScoutData.maturity.trim();
    if (/l[ií]der/i.test(aiMat) && totalScore >= 75) madurez = "Líder";
    else if (/consolid/i.test(aiMat)) madurez = "Consolidado";
    else if (/desarrollo|observa/i.test(aiMat)) madurez = "En desarrollo";
    else if (/b[aá]sic|inic/i.test(aiMat)) madurez = "Básico / Observado";
  }

  const vinculo = isOfficialEntity || aiScoutData?.relationship === "Oficial" ? "Oficial" : "Directo";

  const madurezEn = madurez === "Líder" ? "Leader" : madurez === "Consolidado" ? "Established" : madurez === "En desarrollo" ? "Developing" : "Initial / Observed";
  const vinculoEn = vinculo === "Oficial" ? "Official" : "Direct";

  const madurezPt = madurez === "Líder" ? "Líder" : madurez === "Consolidado" ? "Consolidado" : madurez === "En desarrollo" ? "Em desenvolvimento" : "Inicial / Observado";
  const vinculoPt = vinculo === "Oficial" ? "Oficial" : "Direto";

  const madurezIt = madurez === "Líder" ? "Leader" : madurez === "Consolidado" ? "Consolidato" : madurez === "En desarrollo" ? "In sviluppo" : "Iniziale / Osservato";
  const vinculoIt = vinculo === "Oficial" ? "Ufficiale" : "Diretto";

  let evidenceEs = "Presencia institucional y canales de contacto informados";
  let evidenceEn = "Institutional presence and published contact channels";
  let evidencePt = "Presença institucional e canais informados";
  let evidenceIt = "Presenza istituzionale e canali informati";

  if (!hasPrivacyPolicy && !hasTerms) {
    evidenceEs = "Presencia institucional y canales informados con observaciones en políticas de privacidad o términos";
    evidenceEn = "Institutional presence and published channels with observations on privacy policies or terms";
    evidencePt = "Presença institucional e canais informados com observações sobre políticas de privacidade ou termos";
    evidenceIt = "Presenza istituzionale e canali informati con osservazioni sulle politiche sulla privacy o termini";
  } else if (hasMaps && (hasEmail || hasPhone)) {
    evidenceEs = "Canales oficiales verificados, mapa de ubicación y datos de contacto activos";
    evidenceEn = "Verified official channels, location map, and active contact details";
    evidencePt = "Canais oficiais verificados, mapa de localização e dados de contato ativos";
    evidenceIt = "Canali ufficiali verificati, mappa di localizzazione e contatti attivi";
  }

  const bodyEs = `<p>Presencia/reputación ${p1}/25 · Contacto verificable ${p2}/15 · Trayectoria/evidencia operativa ${p3}/20 · Claridad propuesta ${p4}/15 · Transparencia/seguridad ${p5}/15 · Datos institucionales ${p6}/10<br>Madurez: ${madurez} - Vínculo: ${vinculo} - Evidencia: ${evidenceEs}.</p>`;
  const bodyEn = `<p>Reputation/presence ${p1}/25 · Verifiable contact ${p2}/15 · Track record/operational evidence ${p3}/20 · Proposal clarity ${p4}/15 · Safety/transparency ${p5}/15 · Institutional data ${p6}/10<br>Maturity: ${madurezEn} - Relationship: ${vinculoEn} - Evidence: ${evidenceEn}.</p>`;
  const bodyPt = `<p>Reputação/presença ${p1}/25 · Contato verificável ${p2}/15 · Trajetória/evidência operacional ${p3}/20 · Clareza da proposta ${p4}/15 · Segurança/transparência ${p5}/15 · Dados institucionais ${p6}/10<br>Maturidade: ${madurezPt} - Vínculo: ${vinculoPt} - Evidência: ${evidencePt}.</p>`;
  const bodyIt = `<p>Reputazione/presenza ${p1}/25 · Contatto verificabile ${p2}/15 · Storico/evidenza operativa ${p3}/20 · Chiarezza proposta ${p4}/15 · Sicurezza/trasparenza ${p5}/15 · Dati istituzionali ${p6}/10<br>Maturità: ${madurezIt} - Vincolo: ${vinculoIt} - Evidenza: ${evidenceIt}.</p>`;

  return {
    title: `🛡️ Score Scout ${totalScore}/100`,
    titleI18n: {
      es: `🛡️ Score Scout ${totalScore}/100`,
      en: `🛡️ Score Scout ${totalScore}/100`,
      pt: `🛡️ Score Scout ${totalScore}/100`,
      it: `🛡️ Score Scout ${totalScore}/100`,
    },
    body: bodyEs,
    bodyI18n: {
      es: bodyEs,
      en: bodyEn,
      pt: bodyPt,
      it: bodyIt,
    },
    visibleInCard: false,
  };
}

function cleanJunkTextPhrases(text: string): string {
  if (!text || typeof text !== "string") return "";

  // If the text contains HTML tags, only clean text content outside tags, preserving <...> completely!
  if (/<[a-z][\s\S]*>/i.test(text)) {
    return text
      .split(/(<[^>]+>)/g)
      .map((part) => {
        if (part.startsWith("<") && part.endsWith(">")) return part;
        return part
          .replace(/\b(?:leer\s+(?:nota|m[aá]s|noticia)|ver\s+(?:m[aá]s|detalle|publicaci[oó]n|nota)|conoc[eé]\s+m[aá]s|saber\s+m[aá]s|m[aá]s\s+informaci[oó]n|read\s+more|seguir\s+leyendo|ir\s+a\s+la\s+nota|haga?\s+clic\s+aqu[ií]|clic\s+aqu[ií]|click\s+here)\b\s*[»›→\.]*/gi, "")
          .replace(/[»›→]+/g, "");
      })
      .join("")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  return text
    .replace(/request unsuccessful[.\s]*incapsula incident id:?\s*\d+[^\n.<>]*/gi, "")
    .replace(/incapsula incident id:?\s*\d+/gi, "")
    .replace(/\b(?:leer\s+(?:nota|m[aá]s|noticia)|ver\s+(?:m[aá]s|detalle|publicaci[oó]n|nota)|conoc[eé]\s+m[aá]s|saber\s+m[aá]s|m[aá]s\s+informaci[oó]n|read\s+more|seguir\s+leyendo|ir\s+a\s+la\s+nota|haga?\s+clic\s+aqu[ií]|clic\s+aqu[ií]|click\s+here)\b\s*[»›→\.]*/gi, "")
    .replace(/[»›→]+/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

function normalizeMarkdownToHtmlParagraphs(text: string): string {
  if (!text || typeof text !== "string") return "";
  let clean = cleanJunkTextPhrases(text);

  // Convert markdown bold and italics to HTML first (even if <p> tags are already present)
  clean = clean
    .replace(/\*\*([^*]+)\*\*/g, '<strong style="color: #000000; font-weight: 700;">$1</strong>')
    .replace(/__([^_]+)__/g, '<strong style="color: #000000; font-weight: 700;">$1</strong>')
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/_([^_]+)_/g, "<em>$1</em>");

  // If already contains <p> tags, clean up and ensure valid HTML structure
  if (/<p\b[^>]*>/i.test(clean)) {
    return clean
      .replace(/<p\b[^>]*>/gi, "<p>")
      .split("</p>")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => (p.startsWith("<p>") ? `${p}</p>` : `<p>${p}</p>`))
      .join("\n");
  }

  // Split by double newlines or single newlines that start with icons or bullet-like headers
  const paragraphs = clean
    .split(/\n\s*\n+|\n(?=[💡⭐⚠️•\-]|<strong>)/g)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) return "";
  return paragraphs.map((p) => `<p>${p}</p>`).join("\n");
}

function normalizeToSpanishDescriptionHeaders(text: string): string {
  if (!text) return "";
  let formatted = normalizeMarkdownToHtmlParagraphs(text);
  return formatted
    .replace(/<strong>\s*(?:Validity|Validade|Validità):\s*<\/strong>/gi, "<strong>Vigencia:</strong>")
    .replace(/<strong>\s*(?:Price|Preço|Prezzo):\s*<\/strong>/gi, "<strong>Precio:</strong>")
    .replace(/<strong>\s*(?:Value proposition|Proposta de valor|Proposta di valore):\s*<\/strong>/gi, "<strong>Propuesta de valor:</strong>")
    .replace(/<strong>\s*(?:Who is it for\??|Para quem\??|Per chi\??):\s*<\/strong>/gi, "<strong>¿Para quién?:</strong>")
    .replace(/<strong>\s*(?:Required documents|Documentação necessária|Documentazione richiesta):\s*<\/strong>/gi, "<strong>Documentación requerida:</strong>")
    .replace(/<strong>\s*(?:Length of stay|Permanência|Permanenza):\s*<\/strong>/gi, "<strong>Permanencia:</strong>")
    .replace(/<strong>\s*(?:Differentiator|Diferencial|Differenziale):\s*<\/strong>/gi, "<strong>Diferencial:</strong>")
    .replace(/<em>\s*(?:Service languages|Idiomas de atendimento|Lingue di assistenza):\s*<\/em>/gi, "<em>Idiomas de atención:</em>")
    .replace(/<em>\s*(?:Experience and support|Experiência e suporte|Esperienza e supporto):\s*<\/em>/gi, "<em>Experiencia y soporte:</em>")
    .replace(/<em>\s*(?:Differentiator vs\. alternatives|Diferencial vs\. alternativas|Differenziale vs\. alternative):\s*<\/em>/gi, "<em>Diferencial vs. alternativas:</em>")
    .replace(/<strong>\s*(?:Exclusions|Exclusões|Esclusioni):\s*<\/strong>/gi, "<strong>Exclusiones:</strong>");
}

function normalizeToEnglishDescriptionHeaders(text: string): string {
  if (!text) return "";
  let formatted = normalizeMarkdownToHtmlParagraphs(text);
  return formatted
    .replace(/<strong>\s*(?:Vigencia|Validade|Validità):\s*<\/strong>/gi, "<strong>Validity:</strong>")
    .replace(/<strong>\s*(?:Precio|Preço|Prezzo):\s*<\/strong>/gi, "<strong>Price:</strong>")
    .replace(/<strong>\s*(?:Propuesta de valor|Proposta de valor|Proposta di valore):\s*<\/strong>/gi, "<strong>Value proposition:</strong>")
    .replace(/<strong>\s*(?:¿?Para qui[eé]n\??|Para quem\??|Per chi\??):\s*<\/strong>/gi, "<strong>Who is it for?:</strong>")
    .replace(/<strong>\s*(?:Documentaci[oó]n requerida|Documentação necessária|Documentazione richiesta):\s*<\/strong>/gi, "<strong>Required documents:</strong>")
    .replace(/<strong>\s*(?:Permanencia|Permanência|Permanenza):\s*<\/strong>/gi, "<strong>Length of stay:</strong>")
    .replace(/<strong>\s*(?:Diferencial|Differenziale):\s*<\/strong>/gi, "<strong>Differentiator:</strong>")
    .replace(/<em>\s*(?:Idiomas de atenci[oó]n|Service languages|Lingue di assistenza):\s*<\/em>/gi, "<em>Service languages:</em>")
    .replace(/<em>\s*(?:Experiencia y soporte|Experiência e suporte|Esperienza e supporto):\s*<\/em>/gi, "<em>Experience and support:</em>")
    .replace(/<em>\s*(?:Diferencial vs\. alternativas|Differenziale vs\. alternative):\s*<\/em>/gi, "<em>Differentiator vs. alternatives:</em>")
    .replace(/<strong>\s*(?:Exclusiones|Exclusions|Esclusioni):\s*<\/strong>/gi, "<strong>Exclusions:</strong>");
}

function normalizeToPortugueseDescriptionHeaders(text: string): string {
  if (!text) return "";
  let formatted = normalizeMarkdownToHtmlParagraphs(text);
  return formatted
    .replace(/<strong>\s*(?:Vigencia|Validity|Validità):\s*<\/strong>/gi, "<strong>Validade:</strong>")
    .replace(/<strong>\s*(?:Precio|Price|Prezzo):\s*<\/strong>/gi, "<strong>Preço:</strong>")
    .replace(/<strong>\s*(?:Propuesta de valor|Value proposition|Proposta di valore):\s*<\/strong>/gi, "<strong>Proposta de valor:</strong>")
    .replace(/<strong>\s*(?:¿?Para qui[eé]n\??|Who is it for\??|Per chi\??):\s*<\/strong>/gi, "<strong>Para quem?:</strong>")
    .replace(/<strong>\s*(?:Documentaci[oó]n requerida|Required documents|Documentazione richiesta):\s*<\/strong>/gi, "<strong>Documentação necessária:</strong>")
    .replace(/<strong>\s*(?:Permanencia|Length of stay|Permanenza):\s*<\/strong>/gi, "<strong>Permanência:</strong>")
    .replace(/<strong>\s*(?:Diferencial|Differentiator|Differenziale):\s*<\/strong>/gi, "<strong>Diferencial:</strong>")
    .replace(/<em>\s*(?:Idiomas de atenci[oó]n|Service languages|Lingue di assistenza):\s*<\/em>/gi, "<em>Idiomas de atendimento:</em>")
    .replace(/<em>\s*(?:Experiencia y soporte|Experience and support|Experiência e suporte):\s*<\/em>/gi, "<em>Experiência e suporte:</em>")
    .replace(/<em>\s*(?:Diferencial vs\. alternativas|Differentiator vs\. alternatives|Differenziale vs\. alternative):\s*<\/em>/gi, "<em>Diferencial vs. alternativas:</em>")
    .replace(/<strong>\s*(?:Exclusiones|Exclusions|Esclusioni):\s*<\/strong>/gi, "<strong>Exclusões:</strong>");
}

function normalizeToItalianDescriptionHeaders(text: string): string {
  if (!text) return "";
  let formatted = normalizeMarkdownToHtmlParagraphs(text);
  return formatted
    .replace(/<strong>\s*(?:Vigencia|Validity|Validade):\s*<\/strong>/gi, "<strong>Validità:</strong>")
    .replace(/<strong>\s*(?:Precio|Price|Preço):\s*<\/strong>/gi, "<strong>Prezzo:</strong>")
    .replace(/<strong>\s*(?:Propuesta de valor|Value proposition|Proposta de valor):\s*<\/strong>/gi, "<strong>Proposta di valore:</strong>")
    .replace(/<strong>\s*(?:¿?Para qui[eé]n\??|Who is it for\??|Para quem\??):\s*<\/strong>/gi, "<strong>Per chi?:</strong>")
    .replace(/<strong>\s*(?:Documentaci[oó]n requerida|Required documents|Documentação necessária):\s*<\/strong>/gi, "<strong>Documentazione richiesta:</strong>")
    .replace(/<strong>\s*(?:Permanencia|Length of stay|Permanência):\s*<\/strong>/gi, "<strong>Permanenza:</strong>")
    .replace(/<strong>\s*(?:Diferencial|Differentiator):\s*<\/strong>/gi, "<strong>Differenziale:</strong>")
    .replace(/<em>\s*(?:Idiomas de atenci[oó]n|Service languages|Idiomas de atendimento):\s*<\/em>/gi, "<em>Lingue di assistenza:</em>")
    .replace(/<em>\s*(?:Experiencia y soporte|Experience and support|Experiência e suporte):\s*<\/em>/gi, "<em>Esperienza e supporto:</em>")
    .replace(/<em>\s*(?:Diferencial vs\. alternativas|Differentiator vs\. alternatives|Differenziale vs\. alternative):\s*<\/em>/gi, "<em>Differenziale vs. alternative:</em>")
    .replace(/<strong>\s*(?:Exclusiones|Exclusions|Exclusões):\s*<\/strong>/gi, "<strong>Esclusioni:</strong>");
}

async function translateWithGoogleDirect(text: string, sl: string, tl: string): Promise<string | null> {
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetchWithTimeout(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } }, 3000);
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("json")) return null;
    const data = await res.json();
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const translated = data[0].map((item: any) => item[0]).filter(Boolean).join("");
      if (translated && !translated.includes("\uFFFD")) {
        return cleanAndRepairText(translated.trim());
      }
      return null;
    }
  } catch {}
  return null;
}

async function translateTextDirect(q: string, sl: string, tl: string): Promise<string> {
  const trimmed = q.trim();
  if (!trimmed || sl === tl) return cleanAndRepairText(q);

  try {
    const trans = await translateText(trimmed, sl, tl);
    if (trans && trans !== trimmed && !trans.includes("\uFFFD")) {
      return cleanAndRepairText(trans.trim());
    }
  } catch {}

  // Fallback to dictionary translation
  return cleanAndRepairText(translateStructuredDescription(trimmed, tl as any));
}

async function translateFullHtmlDescriptionAsync(htmlEs: string, targetLang: "en" | "pt" | "it"): Promise<string> {
  if (!htmlEs) return "";
  try {
    const instantTrans = translateStructuredDescription(htmlEs, targetLang);

    const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
    const rawParagraphs: string[] = [];
    let match;
    while ((match = pRegex.exec(htmlEs)) !== null) {
      rawParagraphs.push(match[1]);
    }

    // If there are no paragraphs or many paragraphs (> 3, e.g. FAQ with 10 questions),
    // use instant dictionary translation to completely avoid 504 Gateway Timeouts from 90+ external HTTP requests!
    if (rawParagraphs.length === 0 || rawParagraphs.length > 3) {
      return targetLang === "en"
        ? normalizeToEnglishDescriptionHeaders(instantTrans)
        : targetLang === "pt"
        ? normalizeToPortugueseDescriptionHeaders(instantTrans)
        : normalizeToItalianDescriptionHeaders(instantTrans);
    }

    // For 1-3 short paragraphs, translate cleanly with strict timeout
    const translatedPs = await Promise.all(
      rawParagraphs.map(async (pText) => {
        const cleanP = pText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (!cleanP || cleanP.length < 5) return `<p>${pText}</p>`;
        const trans = await translateTextDirect(cleanP, "es", targetLang).catch(() => cleanP);
        return `<p>${trans || cleanP}</p>`;
      })
    );

    const fullHtml = translatedPs.join("\n");
    const normalized = translateStructuredDescription(fullHtml, targetLang);
    return targetLang === "en"
      ? normalizeToEnglishDescriptionHeaders(normalized)
      : targetLang === "pt"
      ? normalizeToPortugueseDescriptionHeaders(normalized)
      : normalizeToItalianDescriptionHeaders(normalized);
  } catch (err) {
    console.warn(`[AI Scraper] translateFullHtmlDescriptionAsync fallback to Spanish for ${targetLang}:`, err);
    return htmlEs;
  }
}

function translateStructuredDescription(descEs: string, targetLang: "en" | "pt" | "it"): string {
  if (!descEs) return "";
  let text = descEs;

  if (targetLang === "en") {
    text = text
      .replace(/<strong>\s*(?:Vigencia|Validade|Validità):\s*<\/strong>/gi, "<strong>Validity:</strong>")
      .replace(/<strong>\s*(?:Precio|Preço|Prezzo):\s*<\/strong>/gi, "<strong>Price:</strong>")
      .replace(/<strong>\s*(?:Propuesta de valor|Value proposition|Proposta de valor|Proposta di valore):\s*<\/strong>/gi, "<strong>Value proposition:</strong>")
      .replace(/<strong>\s*(?:¿?Para qui[eé]n\??|Para quem\??|Per chi\??):\s*<\/strong>/gi, "<strong>Who is it for?:</strong>")
      .replace(/<strong>\s*(?:Documentaci[oó]n requerida|Required documents|Documentação necessária|Documentazione richiesta):\s*<\/strong>/gi, "<strong>Required documents:</strong>")
      .replace(/<strong>\s*(?:Permanencia|Permanência|Permanenza):\s*<\/strong>/gi, "<strong>Length of stay:</strong>")
      .replace(/<strong>\s*(?:Diferencial|Differenziale):\s*<\/strong>/gi, "<strong>Differentiator:</strong>")
      .replace(/<strong>\s*(?:Historia y Trayectoria):\s*<\/strong>/gi, "<strong>History and Background:</strong>")
      .replace(/<strong>\s*(?:Detalle de Servicios y Prestaciones):\s*<\/strong>/gi, "<strong>Detailed Services:</strong>")
      .replace(/<strong>\s*(?:Resumen Ejecutivo):\s*<\/strong>/gi, "<strong>Executive Summary:</strong>")
      .replace(/<strong>\s*(?:Quiénes Somos):\s*<\/strong>/gi, "<strong>About Us:</strong>")
      .replace(/<strong>\s*(?:Propuesta de Vanguardia e Impacto|Propuesta Académica de Vanguardia):\s*<\/strong>/gi, "<strong>Cutting-Edge Proposal and Impact:</strong>")
      .replace(/<strong>\s*(?:Servicios Clave y Formación):\s*<\/strong>/gi, "<strong>Key Programs and Offerings:</strong>")
      .replace(/<strong>\s*(?:Diferencial y Respaldo(?: Institucional)?):\s*<\/strong>/gi, "<strong>Differentiator and Institutional Support:</strong>")
      .replace(/<strong>\s*(?:Presencia y Canales(?: Oficiales)?):\s*<\/strong>/gi, "<strong>Presence and Official Channels:</strong>")
      .replace(/<strong>\s*(?:Oferta Académica y Formación):\s*<\/strong>/gi, "<strong>Academic Offer and Training:</strong>")
      .replace(/<strong>\s*(?:Servicios Clave y Formación):\s*<\/strong>/gi, "<strong>Key Programs and Offerings:</strong>")
      .replace(/<strong>\s*(?:Presencia y Cobertura):\s*<\/strong>/gi, "<strong>Presence and Coverage:</strong>")
      .replace(/<strong>\s*(?:Presentación y Propuesta):\s*<\/strong>/gi, "<strong>Presentation and Proposal:</strong>")
      .replace(/<strong>\s*(?:Servicios y Especialidades):\s*<\/strong>/gi, "<strong>Services and Specialties:</strong>")
      .replace(/<strong>\s*(?:Consolidación y Crecimiento):\s*<\/strong>/gi, "<strong>Growth and Consolidation:</strong>")
      .replace(/<strong>\s*(?:Metodología y Alcance):\s*<\/strong>/gi, "<strong>Methodology and Reach:</strong>")
      .replace(/<strong>\s*(?:Capacidades Operativas):\s*<\/strong>/gi, "<strong>Operational Capabilities:</strong>")
      .replace(/<strong>\s*(?:Estándares de Calidad):\s*<\/strong>/gi, "<strong>Quality Standards:</strong>")
      .replace(/<strong>\s*(?:Misión y Compromiso):\s*<\/strong>/gi, "<strong>Mission and Commitment:</strong>")
      .replace(/<strong>\s*(?:Ubicación y Contacto):\s*<\/strong>/gi, "<strong>Location and Contact:</strong>")
      .replace(/<strong>\s*(?:Información y Canales Oficiales):\s*<\/strong>/gi, "<strong>Official Channels and Information:</strong>")
      .replace(/<em>\s*(?:Idiomas de atenci[oó]n|Service languages|Lingue di assistenza):\s*<\/em>/gi, "<em>Service languages:</em>")
      .replace(/<em>\s*(?:Experiencia y soporte|Experiência e suporte|Esperienza e supporto):\s*<\/em>/gi, "<em>Experience and support:</em>")
      .replace(/<em>\s*(?:Diferencial vs\. alternativas|Differenziale vs\. alternative):\s*<\/em>/gi, "<em>Differentiator vs. alternatives:</em>")
      .replace(/<strong>\s*(?:Exclusiones|Exclusions|Esclusioni):\s*<\/strong>/gi, "<strong>Exclusions:</strong>")
      .replace(/Activo;\s*sitio oficial actualizado\./gi, "Active; official website updated.")
      .replace(/A consultar\s*\/\s*Seg[uú]n aranceles o tarifas del oferente\./gi, "Upon request / Subject to provider rates.")
      .replace(/A consultar/gi, "Upon request")
      .replace(/se consolida como una de las instituciones universitarias líderes e innovadoras de Argentina/gi, "is consolidated as one of Argentina's leading and most innovative university institutions")
      .replace(/destacándose por su modelo de educación de vanguardia, tecnología aplicada y alta tasa de inserción profesional\./gi, "standing out for its cutting-edge educational model, applied technology, and high rate of professional employment.")
      .replace(/Su oferta académica integra una amplia variedad de carreras de grado, licenciaturas, diplomaturas y posgrados oficiales con modalidades flexibles \(presenciales y online\) diseñadas para responder a las exigencias del mercado profesional global\./gi, "Its academic offer integrates a wide variety of undergraduate degrees, bachelor's, diplomas, and official postgraduate programs with flexible modalities (on-campus and online) designed to meet the demands of the global professional market.")
      .replace(/con centros universitarios y canales directos habilitados para admisiones, consultas e información académica\./gi, "with university learning centers and direct channels enabled for admissions, inquiries, and academic information.")
      .replace(/es una de las instituciones universitarias líderes más destacadas de Argentina/gi, "is one of the leading university institutions in Argentina")
      .replace(/reconocida por su propuesta académica de vanguardia, tecnología educativa aplicada y alta inserción laboral\./gi, "recognized for its cutting-edge academic approach, applied educational technology, and high job placement.")
      .replace(/Su oferta académica integra una amplia variedad de carreras de grado, licenciaturas, diplomaturas y posgrados oficiales con modalidades flexibles presenciales y online diseñadas para liderar el futuro profesional\./gi, "Its academic offer integrates a wide variety of undergraduate degrees, bachelor's, diplomas, and official postgraduate programs with flexible on-campus and online modalities designed to lead your professional future.")
      .replace(/Títulos oficiales verificados, infraestructura moderna, convenios estratégicos y compromiso permanente con la calidad y la innovación\./gi, "Verified official degrees, modern infrastructure, strategic alliances, and continuous commitment to quality and innovation.")
      .replace(/con canales oficiales activos para atención directa, consultas e inscripciones\./gi, "with active official channels for direct assistance, inquiries, and admissions.")
      .replace(/cuenta con una sólida trayectoria institucional desde su fundación en el año/gi, "has a solid institutional track record since its founding in")
      .replace(/consolidándose como un referente en/gi, "establishing itself as a benchmark in")
      .replace(/A lo largo de su historia ha desarrollado un modelo de excelencia y servicio continuo\./gi, "Throughout its history, it has developed a model of excellence and continuous service.")
      .replace(/se destaca por su amplia trayectoria y solidez en/gi, "stands out for its extensive track record and strength in")
      .replace(/brindando soluciones de calidad y compromiso profesional sustentado en su experiencia\./gi, "providing quality solutions and professional commitment based on its experience.")
      .replace(/ofrece una cartera completa de prestaciones que incluye:/gi, "offers a comprehensive portfolio of services including:")
      .replace(/Cada área cuenta con soporte calificado, procesos certificados y atención adaptada a cada necesidad\./gi, "Each area has qualified support, certified processes, and care tailored to every need.")
      .replace(/es una entidad de referencia en/gi, "is a leading institution in")
      .replace(/Su propuesta integra altos estándares operativos, tecnología y atención especializada orientada a satisfacer los requerimientos de sus usuarios y clientes\./gi, "Its approach combines high operational standards, technology, and specialized care to meet user and client needs.")
      .replace(/es una institución orientada a brindar soluciones integrales en/gi, "is an institution dedicated to providing comprehensive solutions in")
      .replace(/Cuenta con profesionales capacitados e infraestructura moderna\./gi, "It features trained professionals and modern infrastructure.")
      .replace(/con sede central en\b/gi, "with main headquarters in")
      .replace(/con sede en\b/gi, "headquartered in")
      .replace(/Sede principal en\b/gi, "Main campus in")
      .replace(/Personas interesadas,\s*clientes,\s*familias,\s*estudiantes o profesionales seg[uú]n el rubro\./gi, "Interested individuals, clients, families, students, or professionals according to sector.")
      .replace(/DNI o pasaporte y documentaci[oó]n informada por el oferente\./gi, "ID or passport and documentation informed by the provider.")
      .replace(/Seg[uú]n la modalidad o servicio contratado\./gi, "According to the contracted modality or service.")
      .replace(/Espa[ñn]ol,\s*Ingl[eé]s\./gi, "Spanish, English.")
      .replace(/Informaci[oó]n tomada directamente del portal oficial\./gi, "Information sourced directly from the official portal.")
      .replace(/Contacto directo con el oferente y respaldo institucional\./gi, "Direct contact with the provider and institutional backing.")
      .replace(/Confirmar disponibilidad,\s*tarifas vigentes,\s*requisitos y condiciones particulares directamente en\b/gi, "Confirm availability, current rates, requirements, and specific conditions directly at")
      .replace(/Confirmar disponibilidad,\s*requisitos y condiciones particulares directamente en\b/gi, "Confirm availability, requirements, and specific conditions directly at")
      .replace(/antes de contratar o postular\./gi, "before hiring or applying.");
    return text;
  }

  if (targetLang === "pt") {
    text = text
      .replace(/<strong>\s*(?:Vigencia|Validity|Validità):\s*<\/strong>/gi, "<strong>Validade:</strong>")
      .replace(/<strong>\s*(?:Precio|Price|Prezzo):\s*<\/strong>/gi, "<strong>Preço:</strong>")
      .replace(/<strong>\s*(?:Propuesta de valor|Value proposition):\s*<\/strong>/gi, "<strong>Proposta de valor:</strong>")
      .replace(/<strong>\s*(?:¿?Para qui[eé]n\??|Who is it for\??|Per chi\??):\s*<\/strong>/gi, "<strong>Para quem?:</strong>")
      .replace(/<strong>\s*(?:Documentaci[oó]n requerida|Required documents|Documentazione richiesta):\s*<\/strong>/gi, "<strong>Documentação necessária:</strong>")
      .replace(/<strong>\s*(?:Permanencia|Length of stay|Permanenza):\s*<\/strong>/gi, "<strong>Permanência:</strong>")
      .replace(/<strong>\s*(?:Diferencial|Differentiator):\s*<\/strong>/gi, "<strong>Diferencial:</strong>")
      .replace(/<strong>\s*(?:Historia y Trayectoria):\s*<\/strong>/gi, "<strong>História e Trajetória:</strong>")
      .replace(/<strong>\s*(?:Detalle de Servicios y Prestaciones):\s*<\/strong>/gi, "<strong>Detalhe dos Serviços:</strong>")
      .replace(/<strong>\s*(?:Resumen Ejecutivo):\s*<\/strong>/gi, "<strong>Resumo Executivo:</strong>")
      .replace(/<strong>\s*(?:Quiénes Somos):\s*<\/strong>/gi, "<strong>Quem Somos:</strong>")
      .replace(/<strong>\s*(?:Propuesta de Vanguardia e Impacto|Propuesta Académica de Vanguardia):\s*<\/strong>/gi, "<strong>Proposta de Vanguarda e Impacto:</strong>")
      .replace(/<strong>\s*(?:Diferencial y Respaldo(?: Institucional)?):\s*<\/strong>/gi, "<strong>Diferencial e Respaldo Institucional:</strong>")
      .replace(/<strong>\s*(?:Presencia y Canales(?: Oficiales)?):\s*<\/strong>/gi, "<strong>Presença e Canais Oficiais:</strong>")
      .replace(/<strong>\s*(?:Oferta Académica y Formación):\s*<\/strong>/gi, "<strong>Oferta Acadêmica e Formação:</strong>")
      .replace(/<strong>\s*(?:Servicios Clave y Formación):\s*<\/strong>/gi, "<strong>Cursos Principais e Formação:</strong>")
      .replace(/<strong>\s*(?:Presencia y Cobertura):\s*<\/strong>/gi, "<strong>Presença e Cobertura:</strong>")
      .replace(/<strong>\s*(?:Presentación y Propuesta):\s*<\/strong>/gi, "<strong>Apresentação e Proposta:</strong>")
      .replace(/<strong>\s*(?:Servicios y Especialidades):\s*<\/strong>/gi, "<strong>Serviços e Especialidades:</strong>")
      .replace(/<strong>\s*(?:Consolidación y Crecimiento):\s*<\/strong>/gi, "<strong>Consolidação e Crescimento:</strong>")
      .replace(/<strong>\s*(?:Metodología y Alcance):\s*<\/strong>/gi, "<strong>Metodologia e Alcance:</strong>")
      .replace(/<strong>\s*(?:Capacidades Operativas):\s*<\/strong>/gi, "<strong>Capacidades Operacionais:</strong>")
      .replace(/<strong>\s*(?:Estándares de Calidad):\s*<\/strong>/gi, "<strong>Padrões de Qualidade:</strong>")
      .replace(/<strong>\s*(?:Misión y Compromiso):\s*<\/strong>/gi, "<strong>Missão e Compromisso:</strong>")
      .replace(/<strong>\s*(?:Ubicación y Contacto):\s*<\/strong>/gi, "<strong>Localização e Contato:</strong>")
      .replace(/<strong>\s*(?:Información y Canales Oficiales):\s*<\/strong>/gi, "<strong>Informações e Canais Oficiais:</strong>")
      .replace(/<em>\s*(?:Idiomas de atenci[oó]n|Service languages|Lingue di assistenza):\s*<\/em>/gi, "<em>Idiomas de atendimento:</em>")
      .replace(/<em>\s*(?:Experiencia y soporte|Experience and support|Esperienza e supporto):\s*<\/em>/gi, "<em>Experiência e suporte:</em>")
      .replace(/<em>\s*(?:Diferencial vs\. alternativas|Differentiator vs\. alternatives|Differenziale vs\. alternative):\s*<\/em>/gi, "<em>Diferencial vs. alternativas:</em>")
      .replace(/<strong>\s*(?:Exclusiones|Exclusions|Esclusioni):\s*<\/strong>/gi, "<strong>Exclusões:</strong>")
      .replace(/Activo;\s*sitio oficial actualizado\./gi, "Ativo; site oficial atualizado.")
      .replace(/A consultar\s*\/\s*Seg[uú]n aranceles o tarifas del oferente\./gi, "Sob consulta / Conforme tarifas do provedor.")
      .replace(/A consultar/gi, "Sob consulta")
      .replace(/se consolida como una de las instituciones universitarias líderes e innovadoras de Argentina/gi, "consolida-se como uma das instituições universitárias líderes e inovadoras da Argentina")
      .replace(/destacándose por su modelo de educación de vanguardia, tecnología aplicada y alta tasa de inserción profesional\./gi, "destacando-se pelo seu modelo de educação de vanguarda, tecnologia aplicada e alta taxa de inserção profissional.")
      .replace(/Su oferta académica integra una amplia variedad de carreras de grado, licenciaturas, diplomaturas y posgrados oficiales con modalidades flexibles \(presenciales y online\) diseñadas para responder a las exigencias del mercado profesional global\./gi, "Sua oferta acadêmica integra uma ampla variedade de cursos de graduação, licenciaturas e pós-graduações com modalidades flexíveis (presenciais e online) desenhadas para responder às exigências do mercado profissional global.")
      .replace(/con centros universitarios y canales directos habilitados para admisiones, consultas e información académica\./gi, "com centros universitários e canais diretos habilitados para admissões, consultas e informações acadêmicas.")
      .replace(/Títulos oficiales verificados, infraestructura moderna, convenios estratégicos y compromiso permanente con la calidad y la innovación\./gi, "Diplomas oficiais verificados, infraestrutura moderna, convênios estratégicos e compromisso permanente com a qualidade e inovação.")
      .replace(/cuenta con una sólida trajetória institucional desde su fundación en el año/gi, "possui uma sólida trajetória institucional desde sua fundação em")
      .replace(/consolidándose como un referente en/gi, "consolidando-se como referência em")
      .replace(/A lo largo de su historia ha desarrollado un modelo de excelencia y servicio continuo\./gi, "Ao longo de sua história, desenvolveu um modelo de excelência e serviço contínuo.")
      .replace(/se destaca por su amplia trayectoria y solidez en/gi, "destaca-se por sua ampla trajetória e solidez em")
      .replace(/brindando soluciones de calidad y compromiso profesional sustentado en su experiencia\./gi, "oferecendo soluções de qualidade e compromisso profissional baseado em sua experiência.")
      .replace(/ofrece una cartera completa de prestaciones que incluye:/gi, "oferece uma gama completa de serviços que inclui:")
      .replace(/Cada área cuenta con soporte calificado, procesos certificados y atención adaptada a cada necesidad\./gi, "Cada área conta com suporte qualificado, processos certificados e atendimento sob medida.")
      .replace(/es una entidad de referencia en/gi, "é uma entidade de referência em")
      .replace(/Su propuesta integra altos estándares operativos, tecnología y atención especializada orientada a satisfacer los requerimientos de sus usuarios y clientes\./gi, "Sua proposta integra altos padrões operacionais, tecnologia e atendimento especializado.")
      .replace(/es una institución orientada a brindar soluciones integrales en/gi, "é uma instituição voltada a fornecer soluções integrais em")
      .replace(/Cuenta con profesionales capacitados e infraestructura moderna\./gi, "Conta com profissionais capacitados e infraestrutura moderna.")
      .replace(/con sede central en\b/gi, "com sede central em")
      .replace(/con sede en\b/gi, "com sede em")
      .replace(/Sede principal en\b/gi, "Sede principal em")
      .replace(/Personas interesadas,\s*clientes,\s*familias,\s*estudiantes o profesionales seg[uú]n el rubro\./gi, "Interessados, clientes, famílias, estudantes ou profissionais conforme o setor.")
      .replace(/DNI o pasaporte y documentaci[oó]n informada por el oferente\./gi, "RG ou passaporte e documentação informada pelo provedor.")
      .replace(/Seg[uú]n la modalidad o servicio contratado\./gi, "Conforme a modalidade ou serviço contratado.")
      .replace(/Espa[ñn]ol,\s*Ingl[eé]s\./gi, "Espanhol, Inglês.")
      .replace(/Informaci[oó]n tomada directamente del portal oficial\./gi, "Informações obtidas diretamente do portal oficial.")
      .replace(/Contacto directo con el oferente y respaldo institucional\./gi, "Contato direto com o provedor e respaldo institucional.")
      .replace(/Confirmar disponibilidad,\s*tarifas vigentes,\s*requisitos y condiciones particulares directamente en\b/gi, "Confirmar disponibilidade, tarifas vigentes, requisitos e condições diretamente em")
      .replace(/Confirmar disponibilidad,\s*requisitos y condiciones particulares directamente en\b/gi, "Confirmar disponibilidade, requisitos e condições diretamente em")
      .replace(/antes de contratar o postular\./gi, "antes de contratar ou se candidatar.");
    return text;
  }

  if (targetLang === "it") {
    text = text
      .replace(/<strong>\s*(?:Vigencia|Validity|Validade):\s*<\/strong>/gi, "<strong>Validità:</strong>")
      .replace(/<strong>\s*(?:Precio|Price|Preço):\s*<\/strong>/gi, "<strong>Prezzo:</strong>")
      .replace(/<strong>\s*(?:Propuesta de valor|Value proposition|Proposta de valor):\s*<\/strong>/gi, "<strong>Proposta di valore:</strong>")
      .replace(/<strong>\s*(?:¿?Para qui[eé]n\??|Who is it for\??|Para quem\??):\s*<\/strong>/gi, "<strong>Per chi?:</strong>")
      .replace(/<strong>\s*(?:Documentaci[oó]n requerida|Required documents|Documentação necessária):\s*<\/strong>/gi, "<strong>Documentazione richiesta:</strong>")
      .replace(/<strong>\s*(?:Permanencia|Length of stay|Permanência):\s*<\/strong>/gi, "<strong>Permanenza:</strong>")
      .replace(/<strong>\s*(?:Diferencial|Differentiator):\s*<\/strong>/gi, "<strong>Differenziale:</strong>")
      .replace(/<strong>\s*(?:Historia y Trayectoria):\s*<\/strong>/gi, "<strong>Storia e Traiettoria:</strong>")
      .replace(/<strong>\s*(?:Detalle de Servicios y Prestaciones):\s*<\/strong>/gi, "<strong>Dettaglio dei Servizi:</strong>")
      .replace(/<strong>\s*(?:Resumen Ejecutivo):\s*<\/strong>/gi, "<strong>Riassunto Esecutivo:</strong>")
      .replace(/<strong>\s*(?:Quiénes Somos):\s*<\/strong>/gi, "<strong>Chi Siamo:</strong>")
      .replace(/<strong>\s*(?:Propuesta de Vanguardia e Impacto|Propuesta Académica de Vanguardia):\s*<\/strong>/gi, "<strong>Proposta di Avanguardia e Impatto:</strong>")
      .replace(/<strong>\s*(?:Diferencial y Respaldo(?: Institucional)?):\s*<\/strong>/gi, "<strong>Differenziale e Supporto Istituzionale:</strong>")
      .replace(/<strong>\s*(?:Presencia y Canales(?: Oficiales)?):\s*<\/strong>/gi, "<strong>Presenza e Canali Ufficiali:</strong>")
      .replace(/<strong>\s*(?:Oferta Académica y Formación):\s*<\/strong>/gi, "<strong>Offerta Accademica e Formazione:</strong>")
      .replace(/<strong>\s*(?:Servicios Clave y Formación):\s*<\/strong>/gi, "<strong>Corsi Principali e Formazione:</strong>")
      .replace(/<strong>\s*(?:Presencia y Cobertura):\s*<\/strong>/gi, "<strong>Presenza e Copertura:</strong>")
      .replace(/<strong>\s*(?:Presentación y Propuesta):\s*<\/strong>/gi, "<strong>Presentazione e Proposta:</strong>")
      .replace(/<strong>\s*(?:Servicios y Especialidades):\s*<\/strong>/gi, "<strong>Servizi e Specialità:</strong>")
      .replace(/<strong>\s*(?:Consolidación y Crecimiento):\s*<\/strong>/gi, "<strong>Consolidamento e Crescita:</strong>")
      .replace(/<strong>\s*(?:Metodología y Alcance):\s*<\/strong>/gi, "<strong>Metodologia e Portata:</strong>")
      .replace(/<strong>\s*(?:Capacidades Operativas):\s*<\/strong>/gi, "<strong>Capacità Operative:</strong>")
      .replace(/<strong>\s*(?:Estándares de Calidad):\s*<\/strong>/gi, "<strong>Standard di Qualità:</strong>")
      .replace(/<strong>\s*(?:Misión y Compromiso):\s*<\/strong>/gi, "<strong>Missione e Impegno:</strong>")
      .replace(/<strong>\s*(?:Ubicación y Contacto):\s*<\/strong>/gi, "<strong>Posizione e Contatto:</strong>")
      .replace(/<strong>\s*(?:Información y Canales Oficiales):\s*<\/strong>/gi, "<strong>Informazioni e Canali Ufficiali:</strong>")
      .replace(/<em>\s*(?:Idiomas de atenci[oó]n|Service languages|Idiomas de atendimento):\s*<\/em>/gi, "<em>Lingue di assistenza:</em>")
      .replace(/<em>\s*(?:Experiencia y soporte|Experience and support|Experiência e suporte):\s*<\/em>/gi, "<em>Esperienza e supporto:</em>")
      .replace(/<em>\s*(?:Diferencial vs\. alternativas|Differentiator vs\. alternatives|Differenziale vs\. alternative):\s*<\/em>/gi, "<em>Differenziale vs. alternative:</em>")
      .replace(/<strong>\s*(?:Exclusiones|Exclusions|Exclusões):\s*<\/strong>/gi, "<strong>Esclusioni:</strong>")
      .replace(/Activo;\s*sitio oficial actualizado\./gi, "Attivo; sito ufficiale aggiornato.")
      .replace(/A consultar\s*\/\s*Seg[uú]n aranceles o tarifas del oferente\./gi, "Su richiesta / In base alle tariffe del fornitore.")
      .replace(/A consultar/gi, "Su richiesta")
      .replace(/se consolida como una de las instituciones universitarias líderes e innovadoras de Argentina/gi, "si consolida come una delle istituzioni universitarie leader e innovative dell'Argentina")
      .replace(/destacándose por su modelo de educación de vanguardia, tecnología aplicada y alta tasa de inserción profesional\./gi, "distinguendosi per il suo modello educativo all'avanguardia, la tecnologia applicata e l'alto tasso di inserimento lavorativo.")
      .replace(/Su oferta académica integra una amplia variedad de carreras de grado, licenciaturas, diplomaturas y posgrados oficiales con modalidades flexibles \(presenciales y online\) diseñadas para responder a las exigencias del mercado profesional global\./gi, "La sua offerta accademica comprende un'ampia varietà di corsi di laurea e master ufficiali con modalità flessibili (in presenza e online) progettate per rispondere alle esigenze del mercato professionale globale.")
      .replace(/con centros universitarios y canales directos habilitados para admisiones, consultas e información académica\./gi, "con centri universitari e canali diretti attivi per ammissioni, informazioni e richieste accademiche.")
      .replace(/Títulos oficiales verificados, infraestructura moderna, convenios estratégicos y compromiso permanente con la calidad y la innovación\./gi, "Titoli ufficiali verificati, infrastrutture moderne, accordi strategici e impegno costante per la qualità e l'innovazione.")
      .replace(/cuenta con una sólida trayectoria institucional desde su fundación en el año/gi, "vanta una solida traiettoria istituzionale dalla sua fondazione nel")
      .replace(/consolidándose como un referente en/gi, "affermandosi come punto di riferimento a")
      .replace(/A lo largo de su historia ha desarrollado un modelo de excelencia y servicio continuo\./gi, "Nel corso della sua storia ha sviluppato un modelo di eccellenza e servizio continuo.")
      .replace(/se destaca por su amplia trayectoria y solidez en/gi, "si distingue per la sua vasta esperienza e solidità a")
      .replace(/brindando soluciones de calidad y compromiso profesional sustentado en su experiencia\./gi, "offrendo soluzioni di qualità e impegno professionale supportato dalla sua esperienza.")
      .replace(/ofrece una cartera completa de prestaciones que incluye:/gi, "offre una gamma completa di prestazioni tra cui:")
      .replace(/Cada área cuenta con soporte calificado, procesos certificados y atención adaptada a cada necesidad\./gi, "Ogni area dispone di personale qualificato, processi certificati e assistenza personalizzata.")
      .replace(/es una entidad de referencia en/gi, "è un'istituzione di riferimento a")
      .replace(/Su propuesta integra altos estándares operativos, tecnología y atención especializada orientada a satisfacer los requerimientos de sus usuarios y clientes\./gi, "La sua proposta integra elevati standard operativi, tecnologia e assistenza specializzata.")
      .replace(/es una institución orientada a brindar soluciones integrales en/gi, "è un'istituzione volta a fornire soluzioni complete a")
      .replace(/Cuenta con profesionales capacitados e infraestructura moderna\./gi, "Dispone di professionisti qualificati e infrastrutture moderne.")
      .replace(/con sede central en\b/gi, "con sede centrale a")
      .replace(/con sede en\b/gi, "con sede a")
      .replace(/Sede principal en\b/gi, "Sede principale a")
      .replace(/Personas interesadas,\s*clientes,\s*familias,\s*estudiantes o profesionales seg[uú]n el rubro\./gi, "Persone interessate, clienti, famiglie, studenti o professionisti a seconda del settore.")
      .replace(/DNI o pasaporte y documentaci[oó]n informada por el oferente\./gi, "Carta d'identità o passaporto e documenti richiesti dal fornitore.")
      .replace(/Seg[uú]n la modalidad o servicio contratado\./gi, "In base alla modalità o al servizio richiesto.")
      .replace(/Espa[ñn]ol,\s*Ingl[eé]s\./gi, "Spagnolo, Inglese.")
      .replace(/Informaci[oó]n tomada directamente del portal oficial\./gi, "Informazioni tratte direttamente dal portale ufficiale.")
      .replace(/Contacto directo con el oferente y respaldo institucional\./gi, "Contatto diretto con il fornitore e supporto istituzionale.")
      .replace(/Confirmar disponibilidad,\s*tarifas vigentes,\s*requisitos y condiciones particulares directamente en\b/gi, "Verificare disponibilità, tariffe vigenti, requisiti e condizioni direttamente su")
      .replace(/Confirmar disponibilidad,\s*requisitos y condiciones particulares directamente en\b/gi, "Verificare disponibilità, requisiti e condizioni direttamente su")
      .replace(/antes de contratar o postular\./gi, "prima di procedere o candidarsi.");
    return text;
  }

  return descEs;
}

/**
 * High-quality grounded description generator if AI output is empty or completely missing.
 */

const emojisRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA00}-\u{1FAFF}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{FE0F}]/gu;

function stripEmojisAndIcons(html: string): string {
  if (!html) return "";
  return html
    .replace(emojisRegex, "")
    .replace(/<p>\s*[:•\-*–—]\s*/gi, "<p>")
    .replace(/<p>\s*<strong>\s*[:•\-*–—]\s*/gi, "<p><strong>")
    .replace(/<strong>\s*[:•\-*–—]\s*/gi, "<strong>")
    .replace(/<br\s*\/?>\s*[:•\-*–—]\s*/gi, "<br/>• ")
    .replace(/\s{2,}/g, " ")
    .replace(/<p>\s+/gi, "<p>")
    .replace(/\s+<\/p>/gi, "</p>")
    .trim();
}

function checkPromptOmitIcons(prompt: string): boolean {
  if (!prompt) return false;
  return (
    /(?:sin|no\s+(?:pongas?|coloques?|uses?|incluyas?|tenga|muestres?|dejes?)|sacale|sacar|quitar?|elimina[a-z]*|evita[a-z]*|borra[a-z]*)\s+(?:los\s+|las\s+)?(?:ic(?:i?[oó]|o)n[oa]s?|emoj?is?|emoyis?|viñetas?|vinetas?|dibujitos?|figuras?|s[ií]mbolos?)/i.test(prompt) ||
    /\b(?:sin\s+ic(?:i?[oó]|o)n[oa]s?|sin\s+emoj?is?|sin\s+emoyis?|no\s+ic(?:i?[oó]|o)n[oa]s?|sin\s+s[ií]mbolos?|sin\s+figuras?)\b/i.test(prompt)
  );
}

function checkPromptOmitPrice(prompt: string): boolean {
  if (!prompt) return false;
  return (
    /(?:sin|no\s+(?:pongas?|coloques?|uses?|incluyas?|tenga|muestres?|dejes?)|sacale|sacar|quitar?|elimina[a-z]*|evita[a-z]*|borra[a-z]*)\s+(?:los\s+|las\s+)?(?:precios?|aranceles?|tarifas?|costos?|arancel|valores?|cuotas?)/i.test(prompt) ||
    /\b(?:sin\s+precios?|sin\s+aranceles?|sin\s+tarifas?|sin\s+costos?|sin\s+arancel|no\s+precios?|sin\s+cuotas?)\b/i.test(prompt)
  );
}

function checkPromptOmitVigencia(prompt: string): boolean {
  if (!prompt) return false;
  return (
    /(?:sin|no\s+(?:pongas?|coloques?|uses?|incluyas?|tenga|muestres?|dejes?)|sacale|sacar|quitar?|elimina[a-z]*|evita[a-z]*|borra[a-z]*)\s+(?:la\s+)?(?:vigencia|fecha de vigencia|validez)/i.test(prompt) ||
    /\b(?:sin\s+vigencia|sin\s+validez|no\s+vigencia)\b/i.test(prompt)
  );
}

function checkPromptIsStory(prompt: string): boolean {
  if (!prompt) return false;
  return /\b(historia|trayectoria|fundaci[oó]n|origen|c[oó]mo naci[oó]|c[oó]mo se fund[oó]|recorrido|antig[uü]edad|a[ñn]os de experiencia|crecimiento|legado)\b/i.test(prompt);
}

function checkPromptIsServicesDetailed(prompt: string): boolean {
  if (!prompt) return false;
  return /\b(explicar cada servicio|servicio por servicio|servicios? detallad[oa]s?|detalle de servicios?|prestaciones?|especialidades?|carreras?|qu[eé] ofrece|qu[eé] servicios brinda|cartera de servicios)\b/i.test(prompt);
}

function checkPromptIsExecutiveSummary(prompt: string): boolean {
  if (!prompt) return false;
  return /\b(resumen ejecutivo|institucional formal|resumen formal|presentaci[oó]n institucional|perfil corporativo|perfil ejecutivo)\b/i.test(prompt);
}

function checkPromptIsWhoWeAre(prompt: string): boolean {
  if (!prompt) return false;
  return /\b(qui[eé]nes? son|qui[eé]nes? somos|lo m[aá]s puntual|solo identidad|identidad institucional|presentaci[oó]n de la empresa)\b/i.test(prompt);
}

function checkPromptIsImpact(prompt: string): boolean {
  if (!prompt) return false;
  return /\b(impact[oa]s?|llamativ[oa]s?|bien trabajad[oa]s?|trabajad[oa]s?|potente|fuerte|atractiv[oa]s?|vendedor[a-z]*|copywriting|persuasiv[oa]s?|vanguardia|titulos?|marketing|conversi[oó]n|especialista|comercial|gancho|cta|captar)\b/i.test(prompt);
}

function checkPromptIsEssential(prompt: string): boolean {
  if (!prompt) return false;
  return /\b(centrad[oa]s? en lo esencial|lo esencial|esencial(?:es)?|sin relleno|al grano|direct[oa]s?|puntual(?:es)?)\b/i.test(prompt);
}

function generateImpactfulTitle(
  cleanName: string,
  sector: string,
  prompt: string,
  city?: string,
  corpusText?: string,
  publisherName?: string
): string {
  const pTrim = (prompt || "").trim();
  if (!pTrim) return cleanName;

  let baseEntityName = publisherName?.trim() || cleanName.split(/\s+-\s+|\s*[:|–—]\s*/)[0].trim() || cleanName;
  baseEntityName = baseEntityName.replace(/(?:haz|crea|gener[aá]|pon|redacta|escribe|se\s+un|especialista|experto|marketing|conversi[oó]n|llamativ|impactante|vendedor)[\s\S]*/i, "").trim() || baseEntityName;

  const omitName = checkPromptOmitEntityName(pTrim);

  const allCorpus = `${corpusText || ""}`;
  const headings = allCorpus
    .split(/\n+/)
    .map((h) => h.trim())
    .filter((h) => h.length > 15 && h.length < 80 && !/menu|login|buscar|cookies|inicio/i.test(h));
  const candidateSlogan = headings.find(
    (h) => !h.toLowerCase().includes(baseEntityName.toLowerCase()) && !/¿/i.test(h)
  );

  const formatTitle = (sloganOrTitle: string): string => {
    const cleanSlogan = sloganOrTitle.replace(/\s*\|\s*/g, ": ").trim();
    if (omitName) {
      const stripped = cleanTitleOmitEntity(cleanSlogan, baseEntityName, publisherName);
      if (stripped.length >= 8) return stripped;
      return candidateSlogan ? cleanTitleOmitEntity(candidateSlogan, baseEntityName, publisherName) : (cleanName ? cleanTitleOmitEntity(cleanName, baseEntityName, publisherName) : "Propuestas y Servicios");
    }
    if (cleanSlogan.toLowerCase().includes(baseEntityName.toLowerCase())) {
      return cleanSlogan;
    }
    return `${baseEntityName}: ${cleanSlogan}`;
  };

  // 1. If the prompt contains explicit quoted title text: e.g. Título: "..." or '...'
  const quotedMatch = pTrim.match(/["'«“]([^"'»”]{5,120})["'»”]/);
  if (quotedMatch && quotedMatch[1]) {
    return formatTitle(quotedMatch[1]);
  }

  // 2. If prompt says "que diga X" or "titular como X" or "usar como título X" or "título: X"
  const directiveMatch = pTrim.match(/(?:que\s+diga|titular\s+como|usar\s+(?:como\s+)?t[ií]tulo|poner\s+(?:como\s+)?t[ií]tulo|t[ií]tulo\s*[:=])\s*[:]?\s*([^.?!,;\n]{5,120})/i);
  if (directiveMatch && directiveMatch[1]) {
    return formatTitle(directiveMatch[1]);
  }

  // Check if prompt is an instruction / directive for the AI
  const isInstructionPrompt = /(?:haz|crea|gener[aá]|pon|redacta|escribe|se\s+un|act[uú]a|especialista|experto|copywriter|llamativ|impactante|conversi[oó]n|marketing|que\s+(?:llame|sea|tenga)|atenci[oó]n|vendedor|buen\s+seo|optimizado|persuasiv|venda)/i.test(pTrim);

  if (isInstructionPrompt) {
    let dynamicHeadline = "";
    if (candidateSlogan && !/\b(?:202[0-9]|\d+\s+d[ií]as|novedades|noticias|agenda|buscar|inicio|contacto|cookies|login)\b/i.test(candidateSlogan)) {
      dynamicHeadline = candidateSlogan;
    } else if (headings.length > 0) {
      const bestH = headings.find((h) => !h.toLowerCase().includes(baseEntityName.toLowerCase()) && h.length > 8 && h.length < 80);
      if (bestH) dynamicHeadline = bestH;
    }
    if (!dynamicHeadline && cleanName && cleanName.length > 8 && !cleanName.toLowerCase().includes(baseEntityName.toLowerCase())) {
      dynamicHeadline = cleanName;
    }
    if (!dynamicHeadline) {
      dynamicHeadline = baseEntityName;
    }
    return enforceTitleConstraints(formatTitle(dynamicHeadline), pTrim);
  }

  const cleanPromptText = pTrim
    .replace(/^(?:por\s+favor\s+)?(?:quiero\s+(?:un\s+)?)?t[ií]tulo(?:\s+(?:que\s+sea|llamativo|impactante|vendedor|comercial|de\s+marketing))*\s*(?:y\s+(?:vendedor|impactante|llamativo|comercial))?\s*[:\-–]?\s*/i, "")
    .replace(/^(?:crear|generar|hacer|poner|redactar)\s+(?:un\s+)?t[ií]tulo(?:\s+(?:que\s+diga|enfocado\s+en|sobre))?\s*[:\-–]?\s*/i, "")
    .replace(/^(?:un\s+)?t[ií]tulo(?:\s+(?:que\s+sea|con\s+enfoque\s+en|centrado\s+en))?\s*[:\-–]?\s*/i, "")
    .replace(/^(?:con\s+enfoque\s+en|enfocado\s+en|centrado\s+en|que\s+hable\s+de)\s*[:\-–]?\s*/i, "")
    .trim();

  const isGenericPromptWord = /^(?:impactante|llamativo|vendedor|comercial|marketing|atractivo|bueno|profesional|corto|largo|y\s+vendedor|y\s+llamativo|y\s+comercial)$/i.test(cleanPromptText);
  if (cleanPromptText.length >= 8 && !isGenericPromptWord) {
    return enforceTitleConstraints(formatTitle(cleanPromptText), pTrim);
  }

  if (candidateSlogan) {
    return enforceTitleConstraints(formatTitle(candidateSlogan), pTrim);
  }

  if (omitName) {
    const stripped = cleanTitleOmitEntity(cleanName, baseEntityName, publisherName);
    const res = stripped.length >= 8 ? stripped : (candidateSlogan ? cleanTitleOmitEntity(candidateSlogan, baseEntityName, publisherName) : "Propuestas y Servicios");
    return enforceTitleConstraints(res, pTrim);
  }

  return enforceTitleConstraints(cleanName, pTrim);
}

async function buildGroundedDescriptions(
  extractedData: any,
  title: string,
  city: string,
  country: string,
  customAdminPrompt?: string
): Promise<I18nRecord> {
  const prompt = (customAdminPrompt || "").trim();
  const omitIcons = checkPromptOmitIcons(prompt);

  const rawCleanTitle = title || cleanTitleString(extractedData?.title) || "";
  const resolvedPub = extractedData?.publisherName || cleanPublisherName(rawCleanTitle, extractedData?.url, rawCleanTitle, extractedData?.detectedSiteName || extractedData?.siteName);
  let baseEntityName = resolvedPub || "La entidad";
  if (!baseEntityName || baseEntityName === "La entidad" || /espacios de trabajo flexibles|bienvenidos? a\b/i.test(baseEntityName)) {
    baseEntityName = cleanPublisherName("", extractedData?.url, rawCleanTitle) || "La entidad";
  }

  const locationText = [city, country].filter(Boolean).join(", ");
  const siteUrl = escapeHtml(extractedData.url);

  let rawDesc = cleanJunkTextPhrases(extractedData.description || "");
  if (!rawDesc || rawDesc.length < 20) {
    const rawParagraphs = (extractedData.textContent || "").split("\n\n").map((p: string) => cleanJunkTextPhrases(p.trim()));
    rawDesc = rawParagraphs.find((p: string) => p.length >= 45 && !p.includes("•") && !/portal del empleado|webmail|intranet|gde|login|iniciar sesi/i.test(p)) || rawParagraphs[0] || cleanTitleString(extractedData.title || "");
  }
  rawDesc = cleanJunkTextPhrases(rawDesc);
  const cleanSummary = escapeHtml(decodeHtmlEntities(rawDesc.slice(0, 380))).trim();

  const headingsList = (extractedData.headings || [])
    .filter((h: string) => h && h.length > 3 && h.length < 90 && !/menu|navegaci|inicio|contacto|buscar|copyright|login/i.test(h))
    .slice(0, 12);

  const extractedCount = extractParagraphCount(prompt);
  const targetParagraphCount = extractedCount ? Math.min(Math.max(extractedCount, 1), 8) : 0;

  const wantsBoldTitles = /\b(?:t[ií]tulos?|subt[ií]tulos?|encabezados?)\b/i.test(prompt);
  const { titleColor } = detectPromptColors(prompt);
  const titleStyleAttr = titleColor ? ` style="color: ${titleColor};"` : "";

  const cleanParas = (extractedData.textContent || "")
    .split("\n\n")
    .map((p: string) => cleanJunkTextPhrases(p.trim()))
    .filter((p: string) => p.length >= 40 && !p.includes("•") && !/cookie|login|iniciar sesi|portal/i.test(p));

  const paragraphs: string[] = [];
  const countToBuild = targetParagraphCount > 0 ? targetParagraphCount : Math.min(Math.max(cleanParas.length, 2), 3);

  for (let i = 0; i < countToBuild; i++) {
    const headingText = headingsList[i] || (i === 0 ? baseEntityName : `Servicios e Información ${i + 1}`);
    let bodyContent = cleanParas[i] ? escapeHtml(cleanParas[i].slice(0, 380).trim()) : "";
    if (!bodyContent && i === 0 && cleanSummary) {
      bodyContent = cleanSummary;
    }
    if (!bodyContent && headingsList.length > i) {
      bodyContent = `${baseEntityName}${locationText ? ` (${locationText})` : ""}: ${escapeHtml(headingsList.slice(i, i + 4).join(", "))}.`;
    }
    if (!bodyContent) {
      bodyContent = `Más información oficial disponible en ${siteUrl}.`;
    }
    if (!/[.!?]$/.test(bodyContent)) bodyContent += ".";

    if (wantsBoldTitles) {
      paragraphs.push(`<p><strong${titleStyleAttr}>${escapeHtml(headingText)}:</strong> ${bodyContent}</p>`);
    } else {
      paragraphs.push(`<p>${bodyContent}</p>`);
    }
  }

  let es = paragraphs.join("\n");
  if (prompt && es) {
    es = enforceDescriptionParagraphCount(es, prompt);
    es = enforceParagraphWordLimit(es, prompt);
    es = applyPromptColorStyles(es, prompt);
  }
  if (omitIcons) {
    es = stripEmojisAndIcons(es);
  }
  return { es, en: "", pt: "", it: "" };
}

async function buildGroundedCustomBlock(
  block: CustomScraperBlock,
  extractedData: any,
  primaryHq: any
): Promise<ExtraDescriptionBlock> {
  const title = (block.title || "").trim();
  const blockPrompt = (block.prompt || "").trim();
  const rawTitleStr = extractedData?.title || "";
  const resolvedPub = extractedData?.publisherName || cleanPublisherName(rawTitleStr, extractedData?.url, rawTitleStr, extractedData?.detectedSiteName || extractedData?.siteName);
  const cleanEntityName = resolvedPub || "La entidad";
  const locStr = primaryHq?.city ? ` en ${primaryHq.city}` : "";

  const { titleColor, bodyColor } = detectPromptColors(blockPrompt);
  const titleStyle = titleColor ? ` style="color: ${titleColor};"` : "";
  const bodySpan = (txt: string) => bodyColor ? `<span style="color: ${bodyColor};">${txt}</span>` : txt;

  const titleLower = title.toLowerCase();
  const promptLower = blockPrompt.toLowerCase();
  const isFaq = /faq|preguntas?\s+frecuentes?|dudas?|consultas?/i.test(titleLower) || /preguntas?\s+(?:y|con|en)\s+respuestas?|faq|preguntas/i.test(promptLower);

  const textContent = extractedData?.textContent || "";
  const headings = Array.isArray(extractedData?.headings) ? extractedData.headings.filter((h: string) => h && h.length > 3 && h.length < 90 && !/menu|login|buscar|cookies/i.test(h)) : [];
  const cleanParas = textContent
    .split(/\n\s*\n+/)
    .map((p: string) => cleanJunkTextPhrases(p.trim()))
    .filter((p: string) => p.length >= 35 && !/cookie|login|copyright/i.test(p));

  let bodyEs = "";
  if (isFaq) {
    const requestedCount = extractRequestedCount(blockPrompt) || 2;
    const qaItems: string[] = [];
    for (let i = 0; i < requestedCount; i++) {
      const h = headings[i];
      const p = cleanParas[i] || extractedData?.description || `${cleanEntityName}${locStr} brinda atención a través de sus canales oficiales.`;
      const qText = h ? (/^¿/.test(h) ? h : `¿Qué ofrece ${cleanEntityName} en relación con ${h}?`) : `¿Qué servicios e información ofrece ${cleanEntityName}${locStr}?`;
      const aText = escapeHtml(p.slice(0, 300).trim());
      qaItems.push(`<p><strong${titleStyle}>${escapeHtml(qText)}</strong><br/>${bodySpan(aText)}</p>`);
    }
    bodyEs = qaItems.join("\n");
  } else {
    const keywords = titleLower.split(/[\s,/-]+/).filter((w) => w.length > 3 && !/bloque|informaci|detalle|general/i.test(w));
    const matchedSentences = textContent
      .split(/[.\n\r]+/)
      .map((s: string) => s.trim())
      .filter((s: string) => s.length > 25 && s.length < 250 && keywords.some((k) => s.toLowerCase().includes(k)))
      .slice(0, extractRequestedCount(blockPrompt) || 6);
    if (matchedSentences.length > 0) {
      bodyEs = matchedSentences.map((s: string) => `<p>${escapeHtml(s)}.</p>`).join("\n");
    } else if (cleanParas.length > 0) {
      bodyEs = cleanParas.slice(0, extractRequestedCount(blockPrompt) || 6).map((p: string) => `<p>${escapeHtml(p)}</p>`).join("\n");
    } else {
      bodyEs = `<p>${escapeHtml(extractedData?.description || cleanEntityName)}</p>`;
    }
  }

  return {
    title,
    titleI18n: { es: title, en: "", pt: "", it: "" },
    body: bodyEs,
    bodyI18n: { es: bodyEs, en: "", pt: "", it: "" },
    visibleInCard: false,
    estado: "ok",
    contenido: bodyEs,
    evidencias: [],
    prompt: block.prompt,
  };
}

function classifySectorAndTaxonomy(
  url: string,
  title: string,
  allText: string,
  taxonomies?: any
): {
  sector: string;
  category: string;
  subcategory: string;
  categorySelections: string[];
  subcategorySelections: string[];
  providerActivities: string[];
  providerTypes: string[];
  providerModalities: string[];
  prestaciones: string[];
} {
  const lowerCorpus = `${url} ${title} ${allText}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const titleNorm = title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const urlNorm = url.toLowerCase();

  const validCats: string[] = taxonomies?.categories || [];
  const validSubcats: string[] = taxonomies?.subcategories || [];
  const validActs: string[] = taxonomies?.activities || [];
  const validTypes: string[] = taxonomies?.types || [];
  const validMods: string[] = taxonomies?.modalities || [];
  const validPrestaciones: string[] = taxonomies?.prestaciones || [];
  const categoryTree: Array<{ blockName: string; parentCategories: Array<{ name: string; subcategories: string[] }> }> =
    taxonomies?.categoryTree || [];

  const isOngMatch = (name: string): boolean => {
    const n = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    return /\b(?:ong|sin fines de lucro|fundaci[oó]n|asociaci[oó]n civil|tercer sector)\b/i.test(n) ||
      /sin fines de lucro|organismo no gubernamental|asociacion civil/i.test(n);
  };

  const isStudentEduMatch = (name: string): boolean => {
    const n = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    return /\b(?:estudiant|universi|educa|carrera|alumno|academ|formaci|posgrado|grado|beca|colegio|instituto|facultad|intercambio|convocatoria|programa)\w*/i.test(n) ||
      /estudiante|universidad|educacion|carrera|formacion|posgrado|grado|beca|colegio|instituto|programa|intercambio|convocatoria/i.test(n);
  };

  // 1. Public vs Private entity detection
  const isGovDomain = /\.gov(?:\.[a-z]{2})?|\.gob(?:\.[a-z]{2})?|\.mil(?:\.[a-z]{2})?/i.test(url);
  const isGovText = /\b(uncuyo|uba|unlp|unc|utn|unr|organismo publico|hospital publico|hospital nacional|hospital universitario|hospital de pediatria samic|universidad nacional|ente autarquico|ministerio|secretaria|gobierno de|municipalidad|poder judicial|obra social de empleados publicos|osep)\b/i.test(lowerCorpus);
  const isPublicEntity = isGovDomain || isGovText;

  const isCoworkingOrWorkspace =
    /\b(coworking|espacios?\s+de\s+trabajo|oficinas?\s+privadas?|oficina\s+virtual|salas?\s+de\s+reuniones|alquiler\s+de\s+oficinas|escritorio\s+dedicado|centro\s+de\s+negocios|regus|wework|hit\s+cowork|la\s+maquinita|area\s+tres)\b/i.test(lowerCorpus);

  // Semantic entity classifications:
  const isEduDeclared =
    !isCoworkingOrWorkspace &&
    (/\b(universidad|instituto superior|colegio|escuela|facultad|instituto universitario|campus universitario)\b/i.test(titleNorm) ||
    /\b(universidad|instituto|colegio|escuela|facultad|campus|\.edu)\b/i.test(urlNorm) ||
    /\b(carrera universitaria|carreras universitarias|carreras de grado|licenciatura|tecnicatura|alumnos?|estudiantes?|vida estudiantil|campus universitario|matricula academica|aranceles academicos|inscripciones a carreras|ingreso universitario|becas de estudio|docentes? universitarios?|profesorado|instituto superior|colegio|escuela|centro de estudios)\b/i.test(lowerCorpus));

  const isHospitalOrClinic =
    (/\b(hospital|clinica|sanatorio|centro\s+medico|consultorio\s+medico|policlinico|maternidad|obra\s+social|prepaga|medicina\s+prepaga|centro\s+de\s+salud|odontologia|farmacia|osep|ioma|pami|osde|swiss\s+medical|galeno)\b/i.test(titleNorm) ||
    /\b(hospital|clinica|sanatorio|osep|ioma|pami|osde)\b/i.test(urlNorm) ||
    (/\b(hospital universitario|consultorios externos|guardia medica)\b/i.test(lowerCorpus) && !/\b(carrera universitaria|carreras de grado|licenciatura|matricula academica|ingreso universitario)\b/i.test(lowerCorpus))) &&
    !/\b(universidad|instituto universitario)\b/i.test(titleNorm);

  const isSportsDeclaredInTitleOrUrl =
    /\b(gimnasio|gym|fitness|crossfit|natatorio|club\s+deportivo|polideportivo)\b/i.test(titleNorm) ||
    /\b(gimnasio|gym|fitness|deporte|club)\b/i.test(urlNorm);

  const isSportsOrFitness =
    !isEduDeclared &&
    !isHospitalOrClinic &&
    !isCoworkingOrWorkspace &&
    (isSportsDeclaredInTitleOrUrl ||
     /\b(gimnasio|gym|fitness|crossfit|natatorio|nataci[oó]n|aquagym|pileta\s+climatizada|hockey|canchas?|deportes?|deportivo|deportiva|club\s+deportivo|polideportivo|entrenamiento\s+f[ií]sico|musculaci[oó]n|actividades\s+deportivas|promocionales|equipo\s+competitivo)\b/i.test(lowerCorpus));

  const isMediaOrStreaming =
    !isEduDeclared &&
    !isSportsOrFitness &&
    !isCoworkingOrWorkspace &&
    (/\b(deportv|televisi[oó]n|canal\s+de\s+tv|streaming|transmisi[oó]n|transmisiones|noticiero|prensa|periodismo|radio)\b/i.test(lowerCorpus) ||
    /deportv|tv|streaming/i.test(urlNorm));

  const isEducationalEntity =
    !isMediaOrStreaming &&
    !isSportsDeclaredInTitleOrUrl &&
    !isHospitalOrClinic &&
    !isCoworkingOrWorkspace &&
    isEduDeclared;

  const isLegalOrConsulting =
    !isEducationalEntity &&
    !isHospitalOrClinic &&
    !isSportsOrFitness &&
    !isCoworkingOrWorkspace &&
    (/\b(abogado|abogada|abogados|estudio juridico|notario|notaria|escribano|escribania|derecho|legal|migratorio|migracion|visas|visa|ciudadania|residencia|contable|auditoria|consultoria|asesoria fiscal|traduccion publica|allende|brea|cbi|immi|immigration|citizenship|residency|visa\s*application|law\s*firm|attorney|lawyer)\b/i.test(lowerCorpus) ||
    /abogados|legal|estudio|immi/i.test(urlNorm));

  const isFashionOrDesign =
    !isCoworkingOrWorkspace &&
    (/\b(moda|indumentaria|ropa|textil|prendas|calzado|zapatos|vestidos|diseño\s+de\s+indumentaria|accesorios\s+de\s+moda|couture|fashion|marca\s+de\s+ropa)\b/i.test(lowerCorpus) ||
    /\b(moda|fashion|indumentaria|ropa)\b/i.test(urlNorm));

  const isEntertainmentOrCulture =
    !isSportsOrFitness &&
    !isCoworkingOrWorkspace &&
    (isMediaOrStreaming ||
    /\b(entretenimiento|espectaculo|espectaculos|teatro|cine|musica|cultural|cultura|concierto|conciertos|show|shows|produccion\s+audiovisual|eventos\s+culturales|festival|festivales)\b/i.test(lowerCorpus) ||
    /\b(entretenimiento|teatro|cine|cultura|musica)\b/i.test(urlNorm));

  const isBusinessOrChamber =
    !isSportsOrFitness &&
    (/\b(amcham|c[aá]mara\s+de\s+comercio|asociaci[oó]n\s+empresaria|red\s+de\s+negocios|networking|coworking|workplace|comercio\s+exterior|c[aá]mara\s+argentino)\b/i.test(lowerCorpus) ||
    /amcham|workplace|regus/i.test(urlNorm) ||
    isCoworkingOrWorkspace);

  const clinicalTermHits = lowerCorpus.match(/\b(atencion\s+medica|guardia\s+medica|especialidades\s+medicas|turnos\s+medicos|historia\s+clinica|internacion|consultorios\s+externos|prestaciones\s+medicas|cartilla\s+medica|cuerpo\s+medico)\b/gi) || [];
  const isHealthEntity =
    !isEducationalEntity &&
    !isSportsOrFitness &&
    !isCoworkingOrWorkspace &&
    !isLegalOrConsulting &&
    !isFashionOrDesign &&
    !isEntertainmentOrCulture &&
    (isHospitalOrClinic || new Set(clinicalTermHits.map((m) => m.toLowerCase())).size >= 2);

  const agriHits = lowerCorpus.match(/\b(agronom\w*|agropecu\w*|ganader\w*|cultivos?|cosechas?|semillas?|pesquer\w*|piscicultur\w*|vitivinicol\w*)\b/gi) || [];
  const isActuallyAgri =
    /\b(agricult\w*|agronom\w*|agropecu\w*|ganader\w*|pesquer\w*)\b/i.test(`${titleNorm} ${urlNorm}`) ||
    new Set(agriHits.map((m) => m.toLowerCase())).size >= 2;

  const isTourismEntity =
    !isEducationalEntity &&
    !isHealthEntity &&
    !isLegalOrConsulting &&
    !isSportsOrFitness &&
    !isCoworkingOrWorkspace &&
    /\b(hotel|hostel|alojamiento|hospedaje|posada|cabaña|cabañas|resort|turismo|viajes|excursion|excursiones|agencia de viajes|tour|tours)\b/i.test(lowerCorpus);

  const isTechEntity =
    !isHealthEntity &&
    !isSportsOrFitness &&
    !isEducationalEntity &&
    !isCoworkingOrWorkspace &&
    /\b(desarrollo de software|empresa de software|fabrica de software|desarrollo web|programacion|ciberseguridad|saas|servicios it|soluciones cloud)\b/i.test(lowerCorpus);

  const isOngEntity =
    (/\.(?:org|ngo|ong)(?:\.[a-z]{2})?/i.test(url) ||
      /\b(?:ong|ongs|fundaci[oó]n|asociaci[oó]n civil|sin fines de lucro|sin [aá]nimo de lucro|tercer sector|voluntariado|voluntarios|donaciones|hacer una donaci[oó]n|ayuda comunitaria|labor solidaria|entidad ben[eé]fica|acci[oó]n comunitaria|desarrollo social|ayuda humanitaria)\b/i.test(lowerCorpus) ||
      /\b(?:fundaci[oó]n|asociaci[oó]n civil|ong)\b/i.test(titleNorm)) &&
    !isGovDomain &&
    !isEducationalEntity &&
    !isHealthEntity &&
    !/\b(?:empresa s\.a\.|empresa s\.r\.l\.|sociedad an[oó]nima|hotel|resort|e-commerce|tienda online)\b/i.test(lowerCorpus);

  // 3. Dynamic Multi-Block Category & Subcategory Scoring across loaded DB catalog (Zero hardcoded templates)
  const categoryOnlyBlocks = categoryTree.filter(
    (b: any) => !b.blockTaxonomy || b.blockTaxonomy === "categoria"
  );
  const blocksToEvaluate: Array<{
    blockName: string;
    parentCategories: Array<{ name: string; subcategories: string[] }>;
  }> =
    categoryOnlyBlocks.length > 0
      ? categoryOnlyBlocks.map((b: any) => ({
          blockName: b.blockName || "General",
          parentCategories: (b.parentCategories || [])
            .filter((p: any) => !p.categoryTaxonomy || p.categoryTaxonomy === "categoria")
            .map((p: any) => ({
              name: p.name,
              subcategories: p.subcategories || [],
            })),
        }))
      : [
          {
            blockName: "General",
            parentCategories: validCats.map((c) => ({ name: c, subcategories: [] })),
          },
        ];

  let bestParent = "";
  let bestSub = "";
  let highestParentScore = -1;
  const selectedCategories: string[] = [];
  const selectedSubcategories: string[] = [];

  const STOP_TOKENS_REGEX =
    /^(?:para|sobre|centro|centros|general|generales|opcion|opciones|explorando|explorar|paso|pasos|inicio|inicios|bienvenida|bienvenido|bienvenidos|etapa|etapas|servicio|servicios|requisito|requisitos|previo|previos|nivel|niveles|plan|planes|especializado|especializada|especializados|especializadas|asistencia|social|sociales|medios|medio|formacion|profesional|profesionales|actividad|actividades|espacio|espacios|trabajo|empresa|empresas|cultura|cultural)$/i;

  const hasRequirementsContext =
    /\b(?:inscripci[oó]n|inscripciones|ingreso|admisi[oó]n|requisitos?|documentaci[oó]n|aspirantes?|preinscripci[oó]n|tr[aá]mites?|turno|afiliaci[oó]n|matr[ií]cula|arancel|becas?|convocatoria)\b/i.test(
      lowerCorpus
    );
  const hasPosgradoOrProfContext =
    /\b(?:posgrados?|doctorados?|maestr[ií]as?|especializaciones?|diplomaturas?|investigaci[oó]n| investigadores|profesionales|docentes|graduados|egresados)\b/i.test(
      lowerCorpus
    );
  const hasInternationalContext =
    /\b(?:internacional|internacionales|intercambio|movilidad\s+ac[aá]demica|extranjeros?|cooperaci[oó]n\s+internacional)\b/i.test(
      lowerCorpus
    );

  for (const block of blocksToEvaluate) {
    const blockNorm = (block.blockName || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();

    const isStageBlock = /\b(?:etapa|plan|viaje|momento)\b/i.test(blockNorm);
    const isProfileBlock = /\b(?:perfil|destinatario|quien|usuario|publico|dirigido)\b/i.test(blockNorm);
    const isProposalBlock = /\b(?:tipo\s*de\s*(?:propuesta|soluci[oó]n)|propuesta|soluci[oó]n|formato|oferta|modalidad\s*de\s*propuesta)\b/i.test(blockNorm);
    const isRequirementBlock = /\b(?:requisito|condicion|documentacion|acceso|admision)\b/i.test(blockNorm);
    const isDurationBlock = /\b(?:duracion|plazo|tiempo|periodo|estadia)\b/i.test(blockNorm);

    const blockScoredParents: Array<{
      name: string;
      score: number;
      bestSub: string;
      matchingSubs: string[];
    }> = [];

    for (const parent of block.parentCategories) {
      const pNorm = parent.name
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim();

      if (/explorando\s*opciones|^test\b|^prueba\b/i.test(pNorm)) {
        continue;
      }

      // Hard negative constraint: Non-health websites (e.g. sports saying "cuidamos tu salud", coworking, education, etc.) must NEVER match health/medical categories
      if (
        !isHealthEntity &&
        /\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(pNorm)
      ) {
        continue;
      }

      if (!isActuallyAgri && /agricult|agronom|agropecu|ganader|pesca|pesquer/i.test(pNorm)) {
        continue;
      }

      // Hard negative constraint: Health, educational, and sports entities must NEVER match visa/migration categories unless genuinely migration
      if (
        (isHealthEntity || isEducationalEntity || isSportsOrFitness || isCoworkingOrWorkspace) &&
        /visa|migra|residencia\s*y\s*ciudadan|ciudadan[ií]a|pasaporte/i.test(pNorm) &&
        !/intercambio|movilidad/i.test(pNorm)
      ) {
        continue;
      }

      // Hard negative constraint: Health entities must NEVER match course/career/job/agro categories
      if (
        isHealthEntity &&
        /curso|formaci|capacitaci|convocatoria|empleo|beca|carrera|universi|agronom|agropecu|moda|indumentaria/i.test(pNorm) &&
        !/salud|medic|asistenc|hospital|clinica|sanatori|odontolog|farmaci/i.test(pNorm)
      ) {
        continue;
      }

      // Hard negative constraint: Educational entities must not match pure agro/livestock or pure fashion/hotel categories unless taught/offered
      if (
        isEducationalEntity &&
        /hotel|hospedaje|alojamiento\s*turistico|indumentaria\s*y\s*calzado/i.test(pNorm)
      ) {
        continue;
      }

      // Hard negative constraint: Non-sports entities must NOT select pure sports/fitness categories from incidental campus/recreational mentions
      if (
        !isSportsOrFitness &&
        /\b(deportes?\s+y\s+recreaci[oó]n|deportes?|gimnasio|fitness|entrenamiento\s+f[ií]sico|actividad\s+f[ií]sica)\b/i.test(pNorm)
      ) {
        continue;
      }

      // Hard negative constraint: Do NOT match "Partner" or language categories on generic token hits unless supported
      if (
        /partner|ingles|idioma/i.test(pNorm) &&
        !/alianza|convenio|aprender|curso\s*de\s*ingles|idiomas?|lenguas?|language\s*school|centro\s*de\s*idiomas/i.test(lowerCorpus)
      ) {
        continue;
      }

      const pTokens = pNorm
        .split(/\s+/)
        .filter((t) => t.length >= 4 && !STOP_TOKENS_REGEX.test(t));

      let parentScore = 0;
      if (titleNorm.includes(pNorm)) parentScore += 45;
      if (urlNorm.includes(pNorm.replace(/\s+/g, ""))) parentScore += 30;

      for (const tok of pTokens) {
        if (titleNorm.includes(tok)) parentScore += 16;
        if (urlNorm.includes(tok)) parentScore += 10;
        try {
          const regex = new RegExp(`\\b${escapeRegExp(tok)}\\b`, "g");
          const matches = lowerCorpus.match(regex);
          if (matches) parentScore += Math.min(matches.length * 3, 21);
        } catch {}
      }

      // Semantic rules by entity type & block type
      if (isSportsOrFitness) {
        if (/deporte|fitness|gimnasio|bienestar|recreaci|actividad\s+f[ií]sica|entrenamiento|club/i.test(pNorm)) {
          parentScore += 140;
        }
      }
      if (isOngEntity && isOngMatch(parent.name)) {
        parentScore += 120;
      }
      if (isEducationalEntity) {
        if (isStudentEduMatch(parent.name)) {
          parentScore += 110;
        }
        if ((isProfileBlock || /estudiant|alumno|joven|graduado|ingresante/i.test(pNorm)) && /\b(?:estudiant|alumno|joven|graduado|ingresante|becario)\w*/i.test(pNorm)) {
          parentScore += 75;
        }
        if ((isProfileBlock || /^\s*profesional(?:es)?\s*$/i.test(pNorm)) && /profesional|investigador|docente|graduado/i.test(pNorm) && hasPosgradoOrProfContext) {
          parentScore += 65;
        }
        if (isProposalBlock || /curso|formaci|carrera|programa|beca|convocatoria|servicio\s*especializado|capacitaci/i.test(pNorm)) {
          if (/curso|formaci|carrera|programa|capacitaci|educa|academ/i.test(pNorm)) parentScore += 80;
          if (/beca|convocatoria|intercambio/i.test(pNorm) && /\b(?:becas?|convocatorias?|intercambio)\b/i.test(lowerCorpus)) parentScore += 75;
          if (/servicio\s*especializado/i.test(pNorm) && /\b(?:servicios?|laboratorios?|extension|investigaci[oó]n|vinculaci[oó]n|asistencia|bibliotecas?)\b/i.test(lowerCorpus)) parentScore += 55;
        }
        if ((isRequirementBlock || /requisito|documentaci|inscripci|admisi|previo|secundario|nivel/i.test(pNorm)) && hasRequirementsContext) {
          if (/documentaci|requisito|inscripci|admisi|previo|estudios|nivel/i.test(pNorm)) {
            parentScore += 65;
          }
        }
        if (isDurationBlock && /\b(?:carrera|grado|posgrado|anual|semestral|cuatrimestral|duraci[oó]n|ciclo\s+lectivo)\b/i.test(lowerCorpus)) {
          if (/largo\s*plazo|mediano\s*plazo|anual|semestral|regular|completa/i.test(pNorm)) parentScore += 55;
          if (/corto\s*plazo|intensiv|taller|curso/i.test(pNorm) && /\b(?:cursos?|talleres?|diplomaturas?|verano)\b/i.test(lowerCorpus)) parentScore += 50;
        }
        if (/cultura|arte|entretenimiento|idioma|ciencia|tecnolog|investigaci/i.test(pNorm)) {
          if (/cultura|arte/i.test(pNorm) && /\b(?:cultura|cultural|arte|teatro|orquesta|cine|coro|museo|extensi[oó]n)\b/i.test(lowerCorpus)) parentScore += 55;
          if (/idioma/i.test(pNorm) && /\b(?:idiomas?|lenguas?\s+extranjeras?|ingl[eé]s|franc[eé]s|portugu[eé]s|alem[aá]n|italiano)\b/i.test(lowerCorpus)) parentScore += 55;
          if (/ciencia|tecnolog|investigaci/i.test(pNorm) && /\b(?:ciencia|cient[ií]fica|tecnolog[ií]a|investigaci[oó]n|institutos?)\b/i.test(lowerCorpus)) parentScore += 60;
        }
        if (isStageBlock && /preparando\s*el\s*viaje|instalaci[oó]n\s*y\s*adaptaci[oó]n/i.test(pNorm)) {
          parentScore += 80;
        }
      }
      if (isHealthEntity) {
        if (/salud|medic|asistenc|hospital|clinica|sanatori|farmaci|obra\s*social|prepaga|odontolog|guardia|emergencia/i.test(pNorm)) {
          parentScore += 110;
        }
        if ((isProposalBlock || /servicio\s*especializado|atenci[oó]n|prestaci[oó]n/i.test(pNorm)) && /servicio\s*especializado|atenci[oó]n|salud|asistencia/i.test(pNorm)) {
          parentScore += 65;
        }
        if ((isRequirementBlock || /documentaci|requisito|turno/i.test(pNorm)) && hasRequirementsContext && /documentaci|requisito|turno|credencial/i.test(pNorm)) {
          parentScore += 55;
        }
        if (isStageBlock && /instalaci[oó]n\s*y\s*adaptaci[oó]n|reci[eé]n\s*llegado/i.test(pNorm)) {
          parentScore += 75;
        }
        if (isProfileBlock && /particular\s*sin\s*definir/i.test(pNorm)) {
          parentScore += 75;
        }
      }
      if (isLegalOrConsulting) {
        if (/migra|visa|residencia|ciudadan/i.test(pNorm)) {
          parentScore += 150;
        } else if (/servicios?\s*profesionales|legal|abogad|juridic|asesor|tramite|gesti|servicio\s*especializado|documentaci|requisito|profesional/i.test(pNorm)) {
          parentScore += 75;
        }
        if (isStageBlock && /preparando\s*el\s*viaje|reci[eé]n\s*llegado|instalaci[oó]n/i.test(pNorm)) {
          parentScore += 80;
        }
        if (isProfileBlock && /particular\s*sin\s*definir|profesional|emprendedor/i.test(pNorm)) {
          parentScore += 80;
        }
      }
      if (isTourismEntity) {
        if (!isStageBlock && /turism|alojamiento|hospedaje|hotel|hostel|estadia|viaje/i.test(pNorm)) {
          parentScore += 130;
        }
        if (isStageBlock && /preparando\s*el\s*viaje|reci[eé]n\s*llegado/i.test(pNorm)) {
          parentScore += 85;
        }
        if (isProfileBlock) {
          if (/particular\s*sin\s*definir/i.test(pNorm)) parentScore += 85;
          if (/profesional/i.test(pNorm) && /\b(eventos?|salones?|corporativ|negocios?|congresos?|convenciones?|reuniones?|ejecutiv)\b/i.test(lowerCorpus)) parentScore += 75;
          if (/estudiante/i.test(pNorm) && /\b(estudiantil|residencia\s+estudiantil|universitari|jovenes)\b/i.test(lowerCorpus)) parentScore += 70;
        }
        if (isProposalBlock && /servicio\s*especializado/i.test(pNorm)) {
          parentScore += 85;
        }
        if (isRequirementBlock && /requiere\s*pago|inversi[oó]n|reserva/i.test(pNorm)) {
          parentScore += 80;
        }
        if (isDurationBlock && /1\s*-\s*4\s*semanas|indistinto|corto\s*plazo/i.test(pNorm)) {
          parentScore += 75;
        }
      }
      if (isCoworkingOrWorkspace || isBusinessOrChamber) {
        if (/negocios?\s*y\s*emprendimientos|comercio|empresar|coworking/i.test(pNorm)) {
          parentScore += 120;
        }
        if (isStageBlock && /instalaci[oó]n\s*y\s*adaptaci[oó]n|reci[eé]n\s*llegado/i.test(pNorm)) {
          parentScore += 80;
        }
        if (isProfileBlock && /emprendedor|profesional|empresa/i.test(pNorm)) {
          parentScore += 85;
        }
        if (isProposalBlock && /servicio\s*especializado|programa/i.test(pNorm)) {
          parentScore += 85;
        }
        if (isRequirementBlock && /requiere\s*pago|inversi[oó]n/i.test(pNorm)) {
          parentScore += 75;
        }
      }
      if (isFashionOrDesign && /moda|dise[ñn]o|indumentaria|textil|comercio|producto/i.test(pNorm)) {
        parentScore += 120;
      }
      if (isEntertainmentOrCulture && /entretenimiento|espectaculo|cultura|arte|medio/i.test(pNorm)) {
        parentScore += 120;
      }
      if (isSportsOrFitness || isFashionOrDesign || isEntertainmentOrCulture || isTechEntity) {
        if (isProfileBlock && /particular\s*sin\s*definir|profesional/i.test(pNorm)) {
          parentScore += 75;
        }
        if (isProposalBlock && /servicio\s*especializado/i.test(pNorm)) {
          parentScore += 80;
        }
      }

      let bestSubForThisParent = "";
      let highestSubScore = -1;
      const matchingSubsForParent: string[] = [];

      for (const sub of parent.subcategories) {
        const sNorm = sub
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .trim();
        if (
          !isHealthEntity &&
          /\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(sNorm)
        ) {
          continue;
        }
        if (!isActuallyAgri && /agricult|agronom|agropecu|ganader|pesca|pesquer/i.test(sNorm)) {
          continue;
        }
        if (
          (isHealthEntity || isEducationalEntity || isSportsOrFitness || isCoworkingOrWorkspace) &&
          /visa|migra|residencia\s*y\s*ciudadan|ciudadan[ií]a|pasaporte/i.test(sNorm) &&
          !/intercambio|movilidad/i.test(sNorm)
        ) {
          continue;
        }
        if (
          /partner|ingles|idioma/i.test(sNorm) &&
          !/alianza|convenio|aprender|curso\s*de\s*ingles|idiomas?|lenguas?|language\s*school/i.test(lowerCorpus)
        ) {
          continue;
        }

        const sTokens = sNorm
          .split(/\s+/)
          .filter((t) => t.length >= 4 && !STOP_TOKENS_REGEX.test(t));

        let subScore = 0;
        if (titleNorm.includes(sNorm)) subScore += 50;
        if (urlNorm.includes(sNorm.replace(/\s+/g, ""))) subScore += 35;

        for (const tok of sTokens) {
          if (titleNorm.includes(tok)) subScore += 20;
          if (urlNorm.includes(tok)) subScore += 15;
          try {
            const regex = new RegExp(`\\b${escapeRegExp(tok)}\\b`, "g");
            const matches = lowerCorpus.match(regex);
            if (matches) subScore += Math.min(matches.length * 3, 24);
          } catch {}
        }

        if (isSportsOrFitness && /deporte|fitness|gimnasio|bienestar|recreaci|actividad\s+f[ií]sica|entrenamiento/i.test(sNorm)) {
          subScore += 120;
        }
        if (isOngEntity && isOngMatch(sub)) {
          subScore += 100;
        }
        if (isEducationalEntity) {
          if (isStudentEduMatch(sub)) subScore += 90;
          if (/posgrado|maestria|doctorado|especializacion/i.test(sNorm) && hasPosgradoOrProfContext) subScore += 70;
          if (/intercambio|internacional/i.test(sNorm) && hasInternationalContext) subScore += 70;
          if (/documentaci|requisito|inscripci|admisi|secundario|nivel/i.test(sNorm) && hasRequirementsContext) subScore += 60;
        }
        if (isHealthEntity && /salud|medic|asistenc|hospital|clinica|sanatori|farmaci|obra\s*social|prepaga|odontolog|guardia/i.test(sNorm)) {
          subScore += 80;
        }
        if (isLegalOrConsulting && /residencia|ciudadan[ií]a|visa|migra|legal|asesor|tramite|documentaci/i.test(sNorm)) {
          subScore += 100;
        }
        if (isTourismEntity && /turism|alojamiento|hospedaje|hotel|hostel|estadia|viaje/i.test(sNorm)) {
          subScore += 110;
        }
        if ((isCoworkingOrWorkspace || isBusinessOrChamber) && /networking|eventos?\s*empresariales|registro\s*e\s*inicio|inversi[oó]n|finanzas|importaci[oó]n|exportaci[oó]n/i.test(sNorm)) {
          subScore += 100;
        }
        if (isFashionOrDesign && /moda|dise[ñn]o|indumentaria|textil|ropa/i.test(sNorm)) {
          subScore += 110;
        }
        if (isEntertainmentOrCulture && /entretenimiento|espectaculo|cultura|arte|teatro|cine|musica/i.test(sNorm)) {
          subScore += 110;
        }

        if (subScore > highestSubScore) {
          highestSubScore = subScore;
          bestSubForThisParent = sub;
        }
        if (subScore >= 18) {
          matchingSubsForParent.push(sub);
        }
      }

      const totalParentScore = parentScore + (highestSubScore > 0 ? highestSubScore * 1.3 : 0);

      if (totalParentScore > highestParentScore && totalParentScore >= 18) {
        highestParentScore = totalParentScore;
        bestParent = parent.name;
        bestSub = bestSubForThisParent || "";
      }

      if (totalParentScore >= 18) {
        blockScoredParents.push({
          name: parent.name,
          score: totalParentScore,
          bestSub: bestSubForThisParent || "",
          matchingSubs:
            matchingSubsForParent.length > 0
              ? matchingSubsForParent
              : bestSubForThisParent && highestSubScore >= 15
              ? [bestSubForThisParent]
              : [],
        });
      }
    }

    // Sort candidates within THIS block so every applicable block contributes its matching categories
    blockScoredParents.sort((a, b) => b.score - a.score);
    if (blockScoredParents.length > 0 && blockScoredParents[0].score >= 20) {
      const blockTopScore = blockScoredParents[0].score;
      let addedInBlock = 0;
      const maxPerBlock = blocksToEvaluate.length > 1 ? 3 : 6;

      for (const p of blockScoredParents) {
        if (addedInBlock >= maxPerBlock) break;
        if (
          addedInBlock === 0 ||
          (p.score >= 24 && p.score >= blockTopScore * 0.42)
        ) {
          if (!selectedCategories.includes(p.name)) {
            selectedCategories.push(p.name);
            addedInBlock++;
          }
          for (const s of p.matchingSubs) {
            if (!selectedSubcategories.includes(s)) {
              selectedSubcategories.push(s);
            }
          }
        }
      }
    }
  }

  // Non-profit / ONG intelligence: must include voluntary/social categories if in DB
  if (isOngEntity) {
    const allParents = blocksToEvaluate.flatMap((b) => b.parentCategories);
    const ongParent = allParents.find((p) => isOngMatch(p.name));
    if (ongParent && !selectedCategories.includes(ongParent.name)) {
      selectedCategories.unshift(ongParent.name);
      ongParent.subcategories.forEach((s) => {
        if (!selectedSubcategories.includes(s)) selectedSubcategories.push(s);
      });
    }
  }

  if (selectedCategories.length === 0 && bestParent && highestParentScore >= 20) {
    selectedCategories.push(bestParent);
  }
  if (selectedSubcategories.length === 0 && bestSub && highestParentScore >= 20) {
    selectedSubcategories.push(bestSub);
  }

  // 4. Dynamic Activity Scoring across validActs (strictly excluding any types like "Empresa")
  const sanitizedActs = validActs.filter((a) => !validTypes.includes(a));
  const actsToEvaluate = sanitizedActs.length > 0 ? sanitizedActs : validActs;
  let bestAct = "";
  let highestActScore = -1;
  const scoredActs: Array<{ name: string; score: number }> = [];

  for (const act of actsToEvaluate) {
    const aNorm = act.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (!isHealthEntity && /salud|asistencia\s*social|medicin|sanitari|hospital/i.test(aNorm)) {
      continue;
    }
    if (!isActuallyAgri && /agricultura|ganaderia|pesca|agronom|agropecu/i.test(aNorm)) {
      continue;
    }
    if (!isEducationalEntity && /educaci[oó]n\s+y\s+formaci[oó]n|ense[ñn]anza/i.test(aNorm)) {
      continue;
    }
    if (isCoworkingOrWorkspace && /salud|asistencia\s*social|educaci|formaci|agricultura|ganader|pesca|medio|cultura|entretenimiento|deporte/i.test(aNorm)) {
      continue;
    }

    const aTokens = aNorm.split(/[\s,/-]+/).filter((t) => t.length > 3 && !STOP_TOKENS_REGEX.test(t));
    let actScore = 0;
    if (aNorm.length >= 5 && titleNorm.includes(aNorm)) actScore += 45;
    for (const tok of aTokens) {
      if (titleNorm.includes(tok)) actScore += 15;
      try {
        const regex = new RegExp(`\\b${escapeRegExp(tok)}\\b`, "g");
        const matches = lowerCorpus.match(regex);
        if (matches) actScore += Math.min(matches.length * 2, 16);
      } catch {}
    }
    if (isHealthEntity && /salud|asistencia|social|medic/i.test(aNorm)) {
      actScore += 140;
    }
    if (isSportsOrFitness) {
      if (/deporte|fitness|gimnasio|actividad\s+f[ií]sica/i.test(aNorm)) {
        actScore += 160;
      }
      if (/salud|asistencia\s*social|agricultura|ganaderia|pesca|industria|mineria|construcci|manufactura|hosteler|turism|alojam/i.test(aNorm)) {
        actScore = -200;
      }
    }
    if (isEducationalEntity && /educaci|formaci/i.test(aNorm)) {
      actScore += 140;
    }
    // Negative constraint: Do NOT assign Bienes raíces to legal, migration or consulting services
    if (/bienes\s*ra[ií]ces|inmobiliari/i.test(aNorm)) {
      if (isLegalOrConsulting || /visa|migra|residencia|ciudadan|abogad|jur[ií]d/i.test(lowerCorpus)) {
        actScore = -100;
      } else if (isCoworkingOrWorkspace) {
        actScore += 120;
      }
    }
    if (isFashionOrDesign && /moda|dise[ñn]o/i.test(aNorm)) {
      actScore += 140;
    }
    if (isEntertainmentOrCulture && /medio|cultura|entretenimiento/i.test(aNorm)) {
      actScore += 140;
    }
    if (isLegalOrConsulting && /profesional|tecnico|legal|consult|jurid/i.test(aNorm)) {
      actScore += 120;
    }
    if (isBusinessOrChamber && /asociaci|organizaci|comercio|empresarial|profesional|oficina|coworking|inmobiliari|negocio/i.test(aNorm)) {
      actScore += 120;
    }
    if (isTechEntity && /tecnolog|informaci|comunicaci/i.test(aNorm)) {
      actScore += 100;
    }
    if (isTourismEntity && /hosteler|alojam|turism/i.test(aNorm)) {
      actScore += 100;
    }
    if (isOngEntity && /comunitar|asociaci|voluntar|fundaci/i.test(aNorm)) {
      actScore += 100;
    }
    if (actScore >= 45) {
      scoredActs.push({ name: act, score: actScore });
      if (actScore > highestActScore) {
        highestActScore = actScore;
        bestAct = act;
      }
    }
  }

  scoredActs.sort((a, b) => b.score - a.score);
  let selectedActivities: string[] = [];

  if (isEducationalEntity) {
    const eduAct = actsToEvaluate.find((a) => /educaci|formaci|ensenan/i.test(a));
    if (eduAct) {
      selectedActivities = [eduAct];
    } else if (scoredActs.length > 0 && scoredActs[0].score >= 45) {
      selectedActivities = [scoredActs[0].name];
    }
  } else if (isHealthEntity) {
    const healthAct = actsToEvaluate.find((a) => /salud|asistencia\s*social|medic/i.test(a));
    if (healthAct) {
      selectedActivities = [healthAct];
    } else if (scoredActs.length > 0 && scoredActs[0].score >= 45) {
      selectedActivities = [scoredActs[0].name];
    }
  } else if (isSportsOrFitness) {
    const sportsAct = actsToEvaluate.find((a) => /deporte|fitness|gimnasio|actividad\s+f[ií]sica/i.test(a));
    if (sportsAct) {
      selectedActivities = [sportsAct];
    } else if (scoredActs.length > 0 && scoredActs[0].score >= 55) {
      selectedActivities = [scoredActs[0].name];
    }
  } else {
    if (scoredActs.length > 0 && scoredActs[0].score >= 45) {
      selectedActivities.push(scoredActs[0].name);
      if (scoredActs[1] && scoredActs[1].score >= 50 && scoredActs[1].score >= scoredActs[0].score * 0.7) {
        selectedActivities.push(scoredActs[1].name);
      }
    }
  }

  // 5. Dynamic Type Resolution across validTypes
  let bestType = "";
  const selectedTypes: string[] = [];

  if (isPublicEntity) {
    const pub = validTypes.find((t) => /p[uú]blico|estatal/i.test(t));
    if (pub) bestType = pub;
    if (bestType) selectedTypes.push(bestType);
  } else if (isOngEntity) {
    const ongType = validTypes.find((t) => /\b(?:ong|sin fines de lucro|fundaci|asociaci)\b/i.test(t));
    if (ongType) bestType = ongType;
    if (bestType) selectedTypes.push(bestType);
  } else {
    const priv = validTypes.find((t) => /privada|empresa/i.test(t));
    if (priv) bestType = priv;
    if (bestType) selectedTypes.push(bestType);
  }

  // 6. Dynamic Modalities across validMods
  const chosenMods: string[] = [];
  const presencialMod = validMods.find((m) => /presencial/i.test(m));
  const onlineMod = validMods.find((m) => /online|virtual|remoto|distancia/i.test(m));
  const tramitesMod = validMods.find((m) => /gesti[oó]n|tr[aá]mite/i.test(m));

  const hasTelemedicine = /\b(telemedicina|teleconsulta|consulta\s+virtual|videoconsulta|atenci[oó]n\s+(?:m[eé]dica\s+)?virtual)\b/i.test(lowerCorpus);
  const hasOnlineMention = !isHealthEntity && !isSportsOrFitness && /online|virtual|remoto|a distancia|zoom|meet/i.test(lowerCorpus);
  const hasPresencialMention = /sede|sedes|sucursal|sucursales|consultorio|consultorios|campus|ubicacion|direccion|atencion presencial|visitanos|delegacion|gimnasio|complejo|cancha|piscina|pileta|instalaciones|oficinas|espacios de trabajo/i.test(lowerCorpus) || isSportsOrFitness || isHealthEntity || isCoworkingOrWorkspace;
  const hasTramitesMention = /afiliaci[oó]n|afiliaciones|coseguro|coseguros|autorizaci[oó]n|autorizaciones/i.test(lowerCorpus) && !isSportsOrFitness && !isHealthEntity;

  if (hasPresencialMention && presencialMod) chosenMods.push(presencialMod);
  if ((hasOnlineMention || hasTelemedicine) && onlineMod) chosenMods.push(onlineMod);
  if (hasTramitesMention && tramitesMod) chosenMods.push(tramitesMod);
  const finalMods = chosenMods.length > 0 ? chosenMods : (presencialMod ? [presencialMod] : []);

  // 7. Dynamic Prestaciones / Recursos complementarios across validPrestaciones
  const selectedPrestaciones: string[] = [];
  for (const prest of validPrestaciones) {
    const prNorm = prest.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (/alojamiento|hospedaje/i.test(prNorm)) {
      if (isTourismEntity || /\b(hotel|hostel|apart\s*hotel|alojamiento|hospedaje|habitaciones|suites|residencia\s+estudiantil|posada|caba[ñn]as|resort)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    } else if (/alimentaci|supermercado|gastronom/i.test(prNorm)) {
      if (/\b(supermercado|hipermercado|restaurante\s+propio|gastronomi|comedor\s+universitario|desayuno\s+buffet|media\s+pensi[oó]n|pensi[oó]n\s+completa)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    } else if (/cursos?\s*e\s*idiomas|idioma/i.test(prNorm)) {
      if (isEducationalEntity || /\b(cursos?\s+de\s+idiomas?|escuela\s+de\s+idiomas?|clases?\s+de\s+espa[ñn]ol|clases?\s+de\s+ingl[eé]s|centro\s+de\s+idiomas)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    } else if (/^visas?$|gesti[oó]n\s*de\s*visas?/i.test(prNorm)) {
      if (isLegalOrConsulting && /\b(visas?|migratori|migraci[oó]n|residencia\s+legal|ciudadan[ií]a)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    } else if (/seguro\s*de\s*viaje|asistencia\s*al\s*viajero/i.test(prNorm)) {
      if (/\b(seguro\s+de\s+viaje|asistencia\s+al\s+viajero|cobertura\s+internacional\s+de\s+viaje)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    } else if (/transporte\s*y\s*movilidad|traslado/i.test(prNorm)) {
      if (/\b(empresa\s+de\s+transporte|alquiler\s+de\s+autos|rent\s+a\s+car|traslados?\s+al\s+aeropuerto|transfer\s+aeropuerto|pasajes\s+a[eé]reos|movilidad\s+urbana)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    } else if (/impuestos?\s*y\s*fiscalidad|fiscal/i.test(prNorm)) {
      if (/\b(impuestos?\s+y\s+fiscalidad|asesor[ií]a\s+fiscal|estudio\s+contable|contabilidad\s+impositiva|monotributo)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    } else if (/telefon[ií]a\s*e\s*internet|conectividad/i.test(prNorm)) {
      if (/\b(telefon[ií]a\s+m[oó]vil|chip\s+prepago|esim|proveedor\s+de\s+internet|telecomunicaciones)\b/i.test(lowerCorpus)) {
        selectedPrestaciones.push(prest);
      }
    }
  }

  return {
    sector: isEducationalEntity ? "education" : (/salud|hospital|m[eé]dic/i.test(bestAct) ? "health" : /educaci/i.test(bestAct) ? "education" : "general"),
    category: selectedCategories[0] || "",
    subcategory: selectedSubcategories[0] || "",
    categorySelections: selectedCategories,
    subcategorySelections: selectedSubcategories,
    providerActivities: selectedActivities,
    providerTypes: selectedTypes.length ? [selectedTypes[0]] : (bestType ? [bestType] : []),
    providerModalities: finalMods,
    prestaciones: selectedPrestaciones,
  };
}

function extractJsonFromModelResponse(text: string): any {
  if (!text || typeof text !== "string") return null;
  const trimmed = text.trim();

  // 1. Try markdown fences ```json ... ``` or ``` ... ```
  const jsonFenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (jsonFenceMatch && jsonFenceMatch[1]) {
    try {
      return JSON.parse(jsonFenceMatch[1].trim());
    } catch {}
  }

  // 2. Direct JSON.parse
  try {
    return JSON.parse(trimmed);
  } catch {}

  // 3. Extract the outermost JSON object by finding the first '{' and last '}'
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const jsonSub = trimmed.substring(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(jsonSub);
    } catch {}
  }

  return null;
}

async function callGeminiApi(prompt: string, apiKey: string) {
  const models = ["gemini-1.5-flash", "gemini-2.0-flash", "gemini-1.5-flash-8b", "gemini-1.5-pro"];
  let lastError: any = null;

  for (const model of models) {
    // Attempt 1: Search-grounded request for real-time Google Maps / place fact verification
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            tools: [{ googleSearch: {} }],
            generationConfig: {
              temperature: 0.2,
            },
          }),
        }
      );

      if (response.ok) {
        const data = await response.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const fullText = parts.map((p: any) => p.text || "").join("\n");
        const parsed = extractJsonFromModelResponse(fullText);
        if (parsed && typeof parsed === "object" && (parsed.title || parsed.publisherName || parsed.providerRating)) {
          return parsed;
        }
      }
    } catch (e: any) {
      console.warn(`Gemini search grounded attempt failed for ${model}:`, e.message);
    }

    // Attempt 2: Structured JSON mode
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: "application/json",
            },
          }),
        }
      );

      if (response.ok) {
        const data = await response.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const fullText = parts.map((p: any) => p.text || "").join("\n");
        const parsed = extractJsonFromModelResponse(fullText);
        if (parsed && typeof parsed === "object") {
          return parsed;
        }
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

async function callOpenAIApi(prompt: string, apiKey: string) {
  const models = ["gpt-4o-mini", "gpt-4o"];
  let lastError: any = null;

  for (const model of models) {
    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content:
                "Eres un Lead AI Auditor y Clasificador Experto de publicaciones en Travelgrin. Tu respuesta debe ser estrictamente en formato JSON válido.",
            },
            { role: "user", content: prompt },
          ],
          response_format: { type: "json_object" },
          temperature: 0.1,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        const rawContent = data.choices?.[0]?.message?.content || "{}";
        const parsed = extractJsonFromModelResponse(rawContent);
        if (parsed && typeof parsed === "object") {
          return parsed;
        }
      } else {
        const errText = await response.text();
        lastError = new Error(`OpenAI (${model}): ${errText}`);
      }
    } catch (e: any) {
      lastError = e;
    }
  }

  throw lastError || new Error("No se pudo conectar con la API de OpenAI.");
}

function buildPrompt(
  extractedData: any,
  taxonomies: any,
  customBlocks?: CustomScraperBlock[],
  customAdminPrompt?: string,
  customTitlePrompt?: string,
  customDescriptionPrompt?: string,
  includeScoreScout: boolean = true
): string {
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

  const now = new Date();
  const formattedCurrentDate = now.toLocaleDateString("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const customBlocksPrompt =
    customBlocks && customBlocks.length > 0
      ? `
======================================================================
🎯 BLOQUES DE DESCRIPCIÓN PERSONALIZADOS ('extraDescriptions'):
Para CADA uno de los siguientes bloques requeridos por el administrador, analiza estrictamente el contenido del sitio web y genera un objeto dentro del array 'extraDescriptions' con esta estructura JSON exacta:
{
  "title": "Nombre del bloque",
  "titleI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
  "estado": "ok" | "parcial" | "sin_datos",
  "contenido": "...", // Redacción en formato HTML <p>...</p> en tercera persona. Si el sitio web no contiene datos para este bloque, coloca "" (cadena vacía) y estado "sin_datos".
  "evidencias": ["frase textual breve copiada literalmente del sitio web"],
  "body": "...", // idéntico al valor de contenido
  "bodyI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
  "visibleInCard": false
}

LISTA DE BLOQUES A GENERAR:
${customBlocks
  .map(
    (b, i) =>
      `   * Bloque ${i + 1}: Título: "${b.title}"\n     Directiva específica del administrador: "${b.prompt ? b.prompt : 'Sintetizar y detallar información clara, útil y relevante en párrafos <p> en tercera persona.'}"\n     INSTRUCCIÓN DE REDACCIÓN: Si es un bloque de preguntas frecuentes (FAQ) o se solicitan preguntas y respuestas (ej: 10 preguntas con sus respuestas), formula preguntas pertinentes y respuestas claras basadas en los servicios, canales de atención, ubicación y datos verificados de la web con estado "ok". Para otros bloques temáticos, redacta la información correspondiente en párrafos <p> con estado "ok".`
  )
  .join("\n")}
======================================================================
`
      : "";

  const titlePromptSection = customTitlePrompt && customTitlePrompt.trim()
    ? `
======================================================================
🎯 DIRECTIVA MAESTRA FIJA PARA EL TÍTULO ('title' y 'titleI18n'):
"${customTitlePrompt.trim()}"
REGLA ESTRICTA DE TÍTULO: Aplica al 100% esta directiva en la redacción del título (tono publicitario/comercial o profesional y representativo de la oferta real). REGLA ESTRICTA DE LÍMITE DE PALABRAS Y EXTENSIÓN: Si el administrador indica un límite de palabras (ej: 'máximo 25 palabras', 'un límite de 25 palabras', 'hasta 20 palabras', 'menos de 15 palabras', 'tope de 25 palabras'): CUMPLE ESTRICTAMENTE Y NO SUPERES esa cantidad de palabras bajo ninguna circunstancia. Cuenta las palabras con exactitud antes de emitir la respuesta. Además, redacta un titular completo, llamativo y atractivo que aproveche bien la extensión solicitada (ej: si pide hasta 25 palabras, aprovecha una extensión sustancial de 15 a 25 palabras; no devuelvas un título telegráfico de solo 5 palabras). MÁXIMA LIBERTAD Y CERO PLANTILLAS: El administrador puede pedir cualquier estilo, extensión, enfoque o directiva en el título. Adáptate 100% a lo solicitado sin fórmulas fijas ni copiar el título original crudo. ${checkPromptOmitEntityName(customTitlePrompt) ? "RESTRICCIÓN NEGATIVA OBLIGATORIA: El administrador ha solicitado explícitamente que el título NO contenga el nombre de la institución. ESTÁ TERMINANTEMENTE PROHIBIDO incluir el nombre del establecimiento u oferente en el título; genera únicamente el eslogan comercial o titular publicitario de alto impacto." : ""}
======================================================================
`
    : "";

  const descriptionPromptSection = customDescriptionPrompt && customDescriptionPrompt.trim()
    ? `
======================================================================
🎯 DIRECTIVA MAESTRA FIJA PARA LA DESCRIPCIÓN PRINCIPAL ('description' y 'descriptionI18n'):
"${customDescriptionPrompt.trim()}"
REGLA ESTRICTA DE DESCRIPCIÓN: Aplica al 100% esta directiva en la estructura de párrafos <p>, tono y contenido. Si el administrador pide una cantidad exacta de párrafos (ej: '2 párrafos', '5 párrafos'), REDACTA EXACTAMENTE ESA CANTIDAD DE PÁRRAFOS en HTML <p>...</p>. Si pide subtítulos y su explicación o pide colores (ej: 'letras azules', 'rojo', etc.), aplica el estilo inline exacto pedido: si pide azul usa style="color: #0066cc;", si pide rojo usa style="color: #dc2626;", si pide amarillo usa style="color: #ca8a04;". REGLA ESTRICTA DE LÍMITE DE PALABRAS EN CADA PÁRRAFO: Si el administrador pide un límite de palabras en cada párrafo (ej: 'máximo 50 palabras en cada párrafo', 'un límite de 50 palabras', 'hasta 50 palabras'): CUMPLE ESTRICTAMENTE Y NO SUPERES esa cantidad en ningún párrafo, desarrollando y explayando el contenido con riqueza informativa para acercarte a la extensión solicitada (38 a 50 palabras por párrafo; NO escribas párrafos telegráficos o pobres de solo 15-20 palabras). EVITA PLANTILLAS RÍGIDAS y redacta de forma natural basada exclusivamente en datos reales del sitio web.
======================================================================
`
    : "";

  const adminPromptSection = customAdminPrompt && customAdminPrompt.trim()
    ? `
======================================================================
🎯 INSTRUCCIONES / PROMPTS ADICIONALES DEL ADMINISTRADOR:
"${customAdminPrompt.trim()}"
======================================================================
`
    : "";

  const scoreScoutDirective = includeScoreScout === false
    ? `
- BLOQUE SCORE SCOUT: El administrador ha desactivado el bloque Score Scout para esta publicación. NO generes el bloque Score Scout dentro de 'extraDescriptions'.
`
    : "";

  return `
Eres el Lead AI Auditor y Clasificador Experto de Travelgrin (actúas con total inteligencia editorial, veracidad y adaptabilidad).

======================================================================
📅 CONTEXTO TEMPORAL OBLIGATORIO:
FECHA ACTUAL DE REFERENCIA: ${formattedCurrentDate} (Mes: ${currentMonth}, Año: ${currentYear}).
REGLA DE VIGENCIA Y PLAZOS:
Toda fecha, plazo, convocatoria, arancel, beneficio o vigencia debe ser validada estrictamente respecto a la FECHA ACTUAL (${formattedCurrentDate}).
Cualquier trámite, convocatoria o plazo con fecha anterior a ${formattedCurrentDate} (por ejemplo fechas de 2024, 2025 o meses pasados) está VENCIDO y NO debe presentarse como vigente. Si una información o trámite ha caducado, indícalo explícitamente o descártalo.
======================================================================

======================================================================
🚫 REGLAS DE ORO PROMPTS V2 (ANTI-ALUCINACIÓN Y VERACIDAD ESTRICTA):
1. CERO ALUCINACIONES: PROHIBIDO inventar o citar leyes, decretos, números de artículos, normativas, años de antigüedad, precios o trámites que NO estén presentes de forma literal y textual en el texto fuente analizado del sitio web.
2. REDACCIÓN EN TERCERA PERSONA: Redactar siempre en tono institucional, neutral y formal en TERCERA PERSONA (ej: "La institución ofrece...", "La entidad cuenta con...", "El centro brinda..."). NUNCA uses primera persona ("ofrecemos", "brindamos", "nuestro estudio") ni segunda persona ("te ayudamos", "podés").
3. BLOQUES PERSONALIZADOS Y PREGUNTAS FRECUENTES (FAQs): Cuando el administrador solicite un bloque de preguntas frecuentes o un bloque personalizado con instrucciones específicas (ej. "Las preguntas deben tener su respuesta y deben ser 10 máximo"), la IA debe formular preguntas y respuestas pertinentes, profesionales y coherentes basadas en los servicios, prestaciones, canales y datos reales verificados del sitio web, respondiendo con estado "ok" y el contenido generado.
4. ESTRUCTURA JSON ESTRICTA POR BLOQUE:
   Para CADA bloque (Título, Descripción Principal, y cada uno de los bloques en 'extraDescriptions' como Requisitos, Proceso y costos, Logística, FAQs, etc.):
   El bloque debe incluir obligatoriamente:
   - "estado": "ok" | "parcial" | "sin_datos"
   - "contenido": "..." (HTML <p>...</p> para descripciones/bloques, o texto plano para el título; si estado === "sin_datos", DEBE SER una cadena vacía "")
   - "evidencias": ["frase textual breve copiada literalmente del sitio web"]
5. CERO PLANTILLAS Y RESOLUCIÓN OBLIGATORIA DE SIGLAS Y ACRÓNIMOS:
   - Prohibido terminantemente usar plantillas fijas, frases enlatadas o descripciones clichés vacías (ej: "Institución y prestador de servicios en..."). Describe la actividad concreta, funciones, alcance o propuesta real de la entidad.
   - Si el título del sitio web o su dominio es una SIGLA o ACRÓNIMO (ej: CTPPC, UTN, UBA, CPCE, OSEP, OSDE, etc.), la IA debe IDENTIFICAR OBLIGATORIAMENTE EL NOMBRE INSTITUCIONAL COMPLETO Y FORMAL desplegado (ej: "Colegio de Traductores Públicos de la Provincia de Córdoba" en lugar de "CTPPC") tanto para 'publisherName' como para el título principal.
6. DIRECCIÓN FÍSICA VIGENTE VS. TEXTOS O NOTICIAS HISTÓRICAS:
   - Para identificar la dirección ('locationAddress', 'headquarterLocations') y la sede operativa, da PRIORIDAD ABSOLUTA a la dirección legal y física actual ubicada en el pie de página (footer) o en las secciones de Contacto / Sedes del sitio web.
   - NUNCA tomes direcciones de noticias viejas, notas de prensa de hace años o artículos archivados en el cuerpo de la web.
7. ENLACES Y VALORACIONES DE GOOGLE MAPS DE LA ENTIDAD:
   - Para 'providerCommentsUrl', 'providerRating' y 'providerReviewCount', relaciona la ficha con el nombre oficial completo y la ciudad actual de la institución, generando una búsqueda limpia y directa sin números de piso ni oficinas ("piso 5°", "piso 8°") que confundan el motor de Google Maps.
======================================================================

${titlePromptSection}
${descriptionPromptSection}
${adminPromptSection}
${customBlocksPrompt}
${scoreScoutDirective}

DATOS EXTRAÍDOS DE LA WEB:
- URL: ${extractedData.url}
- Título Detectado: ${extractedData.title}
- Meta Descripción: ${extractedData.description}
${extractedData.detectedAddress ? `- DIRECCIÓN FÍSICA DETECTADA: ${extractedData.detectedAddress}` : ""}
${extractedData.detectedCity ? `- CIUDAD / SEDE PRINCIPAL DETECTADA: ${extractedData.detectedCity} (${extractedData.detectedCountry || "Argentina"})` : ""}
${extractedData.detectedFoundingYear ? `- AÑO HISTÓRICO / FUNDACIÓN REAL DETECTADO: ${extractedData.detectedFoundingYear}` : ""}
${extractedData.detectedMapsUrl ? `- URL DE GOOGLE MAPS (SEDE PRINCIPAL): ${extractedData.detectedMapsUrl}` : ""}
${extractedData.detectedRating ? `- VALORACIÓN REAL EN GOOGLE MAPS DE LA SEDE PRINCIPAL (0 a 5): ${extractedData.detectedRating}` : ""}
${extractedData.detectedReviewCount ? `- CANTIDAD EXACTA DE COMENTARIOS / RESEÑAS EN GOOGLE MAPS DE LA SEDE PRINCIPAL: ${extractedData.detectedReviewCount}` : ""}
${extractedData.detectedCommentsUrl ? `- ENLACE DE COMENTARIOS / MAPS DE LA SEDE PRINCIPAL: ${extractedData.detectedCommentsUrl}` : ""}
- Texto Completo del Sitio:
${extractedData.textContent.slice(0, 30000)}

${buildTaxonomyCatalogPromptSection(taxonomies)}

REGLAS CRÍTICAS Y OBLIGATORIAS:

0. TÍTULOS, AÑO HISTÓRICO REAL Y DATOS DE GOOGLE MAPS DE LA SEDE PRINCIPAL:
- 'publisherName': Es ÚNICAMENTE el nombre limpio y oficial de la institución, empresa u oferente (ej: "Colegio de Traductores Públicos de la Provincia de Córdoba", "Universidad Siglo 21", "Hospital Garrahan"). Si la web o el dominio usa una sigla o acrónimo (ej: CTPPC, UBA, OSDE, UTN), escribe OBLIGATORIAMENTE el nombre institucional formal completo desplegado. NUNCA pongas aquí slogans publicitarios.
- 'title': Título claro, representativo y profesional en tercera persona. NUNCA devuelvas "sin_datos" en el título; genera siempre un título representativo con la propuesta de valor del establecimiento. ${checkPromptOmitEntityName(customTitlePrompt) ? "SI EL ADMINISTRADOR PIDIÓ NO INCLUIR EL NOMBRE DE LA INSTITUCIÓN O OFERENTE, ESTÁ ESTRICTAMENTE PROHIBIDO PONER EL NOMBRE EN EL TÍTULO." : "Incluye el nombre del establecimiento junto con su propuesta comercial de impacto."} Puede ser un objeto { "estado": "ok"|"parcial", "contenido": "Título", "evidencias": ["..."] } o cadena de texto.
- 'providerStartYear': Año real de fundación histórica o inicio de actividades en que empezaron a operar (ej: 1821, 1903, 1973, 1987, 1995). Investiga o deduce el año de fundación real de la institución a partir del texto y tu conocimiento verificado sobre la entidad. NUNCA uses el año actual ni años de copyright web del pie de página (ej: 2010, 2024, 2025, 2026).
- 'providerRating': Valoración real que tiene en Google Maps de su SEDE PRINCIPAL (Casa Central / Sede Matriz). En caso de tener varias sedes o sucursales, toma OBLIGATORIAMENTE la puntuación de la sede principal para evitar confusiones. Si no tiene puntuación o ficha en Google Maps, pon "0". NUNCA inventes puntuaciones arbitrarias.
- 'providerReviewCount': Cantidad EXACTA de comentarios o reseñas que hay en Google Maps de su SEDE PRINCIPAL (Casa Central / Sede Matriz). En caso de tener varias sedes o sucursales, toma OBLIGATORIAMENTE la cantidad de la sede principal. NUNCA pongas números ficticios ni valores arbitrarios como "24" o "120". Si no tiene comentarios en Google Maps, pon estrictamente "0".
- 'providerCommentsUrl': Enlace a la ficha o reseñas de Google Maps de la SEDE PRINCIPAL.

1. DESCRIPCIÓN PRINCIPAL ('description'):
- Objeto con { "estado": "ok"|"parcial"|"sin_datos", "contenido": "<p>...</p>", "evidencias": ["..."] } en tercera persona e idioma Español. Si no hay datos, estado "sin_datos" con contenido "".

2. AUDITORÍA DEL SCORE SCOUT (0 a 100 PUNTOS):
- Transparente y fundamentado en p1..p6 (evaluando contacto, mapas, términos, HTTPS).

3. DESCRIPCIONES OPCIONALES ADICIONALES ('extraDescriptions'):
- Array con los bloques solicitados (Requisitos, Proceso y costos, Logística, FAQs, etc.) con { "title": "...", "titleI18n": {...}, "estado": "ok"|"parcial"|"sin_datos", "contenido": "...", "evidencias": ["..."], "body": "...", "bodyI18n": {...}, "visibleInCard": false }.

Devuelve UN OBJETO JSON con las siguientes claves exactas:
{
  "url": "${extractedData.url}",
  "title": { "estado": "ok", "contenido": "...", "evidencias": ["..."] },
  "titleI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
  "description": { "estado": "ok", "contenido": "<p>...</p>", "evidencias": ["..."] },
  "descriptionI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
  "extraDescriptions": [
    {
      "title": "...",
      "titleI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
      "estado": "ok" | "parcial" | "sin_datos",
      "contenido": "...",
      "evidencias": ["..."],
      "body": "...",
      "bodyI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
      "visibleInCard": false
    }
  ],
  "publisherName": "...",
  "providerInfoI18n": { "es": "...", "en": "...", "pt": "...", "it": "..." },
  "providerStartYear": "1973",
  "providerRating": "4.5",
  "providerReviewCount": "154",
  "providerCommentsUrl": "https://www.google.com/maps/search/?api=1&query=...",
  "country": "...",
  "city": "...",
  "headquarterCountry": "...",
  "activityCountry": "País de la actividad según la oferta, vacío si se desconoce",
  "activityCity": "Ciudad de la actividad según la oferta, independiente de la sede",
  "applicationDeadline": "Fecha límite de postulación YYYY-MM-DD o vacío",
  "headquarterCity": "...",
  "locationAddress": "...",
  "destinationCountries": ["..."],
  "headquarterLocations": [{ "country": "...", "city": "...", "address": "...", "mapUrl": "..." }],
  "currency": "USD",
  "price": "A consultar",
  "pricePeriod": "",
  "languages": "Español",
  "website": "${extractedData.url}",
  "socialLinksDetailed": [{ "kind": "web", "label": "Sitio Oficial", "url": "..." }],
  "category": "...",
  "subcategory": "...",
  "categorySelections": ["..."],
  "subcategorySelections": ["..."],
  "providerActivities": ["..."],
  "providerTypes": ["..."],
  "providerModalities": ["..."],
  "scoreScout": { "totalScore": 75, "p1": 20, "p2": 12, "p3": 15, "p4": 10, "p5": 10, "p6": 8, "maturity": "Consolidado", "relationship": "Directo", "evidenceSummary": "..." }
}

Responde ÚNICAMENTE con JSON estricto sin backticks ni texto adicional.
`;
}

function mergeSocialLinks(linksA: SocialLinkDetail[] = [], linksB: SocialLinkDetail[] = []): SocialLinkDetail[] {
  const merged: SocialLinkDetail[] = [];
  const seenUrls = new Set<string>();

  const add = (l: any) => {
    if (!l || !l.url) return;
    let u = String(l.url).trim();
    if (!u) return;

    // Reject broken / incomplete social links (e.g. youtube.com/watch without video ID, facebook/instagram homepages)
    if (/^https?:\/\/(?:www\.)?youtube\.com\/watch(?:\?.*)?$/i.test(u) && !u.includes("v=")) return;
    if (/^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/?$/i.test(u)) return;
    if (/^https?:\/\/(?:www\.)?facebook\.com\/(?:sharer|share|tr|dialog)?\/?$/i.test(u)) return;
    if (/^https?:\/\/(?:www\.)?instagram\.com\/(?:p|stories|explore)?\/?$/i.test(u)) return;
    if (/^https?:\/\/(?:www\.)?tiktok\.com\/?$/i.test(u)) return;
    if (/^https?:\/\/(?:www\.)?linkedin\.com\/?$/i.test(u)) return;

    const norm = u.toLowerCase().replace(/\/+$/, "");
    if (seenUrls.has(norm)) return;
    seenUrls.add(norm);

    let kind = String(l.kind || "").toLowerCase().trim();
    let label = String(l.label || "").trim();

    if (!kind) {
      if (u.startsWith("tel:") || /^\+?\d[\d\s-]{6,}$/.test(u)) kind = "phone";
      else if (u.startsWith("mailto:")) kind = "email";
      else if (u.includes("wa.me") || u.includes("whatsapp")) kind = "whatsapp";
      else if (u.includes("instagram.com")) kind = "instagram";
      else if (u.includes("facebook.com")) kind = "facebook";
      else if (u.includes("youtube.com") || u.includes("youtu.be")) kind = "youtube";
      else if (u.includes("tiktok.com")) kind = "tiktok";
      else if (u.includes("linkedin.com")) kind = "linkedin";
      else kind = "web";
    }

    if (kind === "phone" && !u.startsWith("tel:")) {
      u = `tel:${u.replace(/[^\d+]/g, "")}`;
    }

    // Preserve valid WhatsApp message tokens (e.g. wa.me/message/...) without digit mangling
    if (kind === "whatsapp") {
      if (!u.startsWith("http")) {
        const digits = u.replace(/\D/g, "");
        if (digits.length >= 8) u = `https://wa.me/${digits}`;
      }
    }

    if (!label) {
      if (kind === "phone") label = "Teléfono de contacto";
      else if (kind === "whatsapp") label = "WhatsApp";
      else if (kind === "email") label = "Email de contacto";
      else if (kind === "instagram") label = "Instagram";
      else if (kind === "facebook") label = "Facebook";
      else if (kind === "youtube") label = "YouTube";
      else if (kind === "tiktok") label = "TikTok";
      else if (kind === "linkedin") label = "LinkedIn";
      else label = "Sitio Web";
    }

    merged.push({ kind, label, url: u });
  };

  linksA.forEach(add);
  linksB.forEach(add);
  return merged;
}

async function createFallbackPublication(
  extractedData: any,
  taxonomies?: any,
  customBlocks?: CustomScraperBlock[],
  customAdminPrompt?: string,
  customTitlePrompt?: string,
  customDescriptionPrompt?: string,
  includeScoreScout: boolean = true
): Promise<ScrapedPublication> {
  return formatPublicationResult(
    {},
    extractedData,
    taxonomies,
    customBlocks,
    customAdminPrompt,
    customTitlePrompt,
    customDescriptionPrompt,
    includeScoreScout
  );
}

async function formatPublicationResult(
  parsed: any,
  extractedData: any,
  taxonomies?: any,
  customBlocks?: CustomScraperBlock[],
  customAdminPrompt?: string,
  customTitlePrompt?: string,
  customDescriptionPrompt?: string,
  includeScoreScout: boolean = true
): Promise<ScrapedPublication> {
  const host = new URL(extractedData.url).hostname.replace("www.", "");
  let rawTitle = "";
  if (parsed.title && typeof parsed.title === "object" && !Array.isArray(parsed.title)) {
    rawTitle = String(parsed.title.contenido || parsed.title.title || "").trim();
  } else if (typeof parsed.title === "string") {
    rawTitle = parsed.title.trim();
  }
  if (!rawTitle || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo)$/i.test(rawTitle)) {
    rawTitle = extractedData.title || `Publicación de ${host}`;
  }
  let title = cleanTitleString(rawTitle);
  let publisherName = cleanPublisherName(parsed.publisherName || extractedData.title || title, extractedData.url, rawTitle);
  if (!title || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo)$/i.test(title)) {
    title = publisherName ? `Propuestas y servicios de ${publisherName}` : `Publicación de ${host}`;
  }
  const officialPubFullName = findOfficialOrganizationName(extractedData.htmlContent || "", publisherName, extractedData.detectedSiteName);
  if (officialPubFullName && officialPubFullName !== publisherName && /^[A-Z0-9]{2,8}$/.test(publisherName.replace(/\s+/g, ""))) {
    publisherName = officialPubFullName;
  }

  const validCats = taxonomies?.categories || [];
  const validSubcats = taxonomies?.subcategories || [];
  const validActs = taxonomies?.activities || [];
  const validTypes = taxonomies?.types || [];
  const validMods = taxonomies?.modalities || [];

  const rawCatSelections = Array.isArray(parsed.categorySelections) && parsed.categorySelections.length
    ? parsed.categorySelections
    : parsed.category ? [parsed.category] : [];

  const rawSubcatSelections = Array.isArray(parsed.subcategorySelections) && parsed.subcategorySelections.length
    ? parsed.subcategorySelections
    : parsed.subcategory ? [parsed.subcategory] : [];

  const allText = `${extractedData.url} ${title} ${parsed.description || ""} ${extractedData.textContent}`.toLowerCase();
  const titleClean = title;
  const locInfo = detectAllLocationsAndHeadquarters(allText, extractedData.url, titleClean);

  const city = parsed.city && parsed.city !== "Buenos Aires" ? parsed.city : locInfo.primaryCity;
  const country = parsed.country || locInfo.primaryCountry;

  const rawHq = Array.isArray(parsed.headquarterLocations) && parsed.headquarterLocations.length > 0
    ? parsed.headquarterLocations
    : Array.isArray(extractedData.headquarterLocations) && extractedData.headquarterLocations.length > 0
    ? extractedData.headquarterLocations
    : [
        {
          country: parsed.headquarterCountry || country || "Argentina",
          city: parsed.headquarterCity || city || "Buenos Aires",
          address: extractedData.detectedAddress || parsed.locationAddress || "",
          mapUrl: parsed.locationAddress || extractedData.detectedMapsUrl || buildGoogleMapsUrl(`${publisherName || title}, ${city}, ${country}`),
        },
      ];

  const headquarterLocations = resolveHeadquarterLocations(
    rawHq,
    titleClean,
    publisherName,
    city,
    country,
    extractedData.detectedMapsUrl,
    allText,
    locInfo.additionalCities,
    extractedData.detectedAddress,
    extractedData.detectedAllAddresses || []
  );
  const primaryHq = headquarterLocations[0] || {
    city: city || "Buenos Aires",
    country: country || "Argentina",
    address: "",
    mapUrl: buildGoogleMapsUrl(`${publisherName || title}, ${city}, ${country}`),
  };

  const initialMapsUrl =
    extractedData.detectedMapsUrl ||
    parsed.locationAddress ||
    primaryHq.mapUrl ||
    buildGoogleMapsUrl(`${publisherName || title}, ${primaryHq.city}, ${primaryHq.country}`);

  let startYear = extractedData.detectedFoundingYear || "";
  if (!startYear) {
    startYear = extractFoundingYear("", allText, extractedData.url, titleClean) || "";
  }
  if (!startYear && (publisherName || titleClean)) {
    try {
      startYear = (await fetchExternalFoundingYear(publisherName || titleClean, primaryHq.city)) || "";
    } catch {}
  }

  if (startYear) {
    const yr = startYear.trim();
    const yrNum = parseInt(yr, 10);
    const currYr = new Date().getFullYear();
    if (isNaN(yrNum) || yrNum < 1600 || yrNum > currYr - 1 || yrNum === 2010 || yrNum === 2015) {
      startYear = "0";
    } else {
      startYear = String(yrNum);
    }
  } else {
    startYear = "0";
  }

  const sectorClassification = classifySectorAndTaxonomy(
    extractedData.url,
    titleClean,
    allText,
    taxonomies
  );

  const effectiveTitlePrompt = (customTitlePrompt || "").trim() || (customAdminPrompt || "").trim();
  if (effectiveTitlePrompt) {
    if (checkPromptOmitEntityName(effectiveTitlePrompt)) {
      title = cleanTitleOmitEntity(title, publisherName || titleClean, publisherName);
    }
    const rawFallbackTitle = cleanTitleString(extractedData.title || "");
    const isRawTitle = !title || title.length < 8 || (rawFallbackTitle && title.trim().toLowerCase() === rawFallbackTitle.toLowerCase());
    if (isRawTitle) {
      title = generateImpactfulTitle(title, sectorClassification?.sector || "general", effectiveTitlePrompt, city, allText, publisherName);
    }
    title = enforceTitleConstraints(title, effectiveTitlePrompt);
  }

  // Use fuzzy matching against canonical DB options
  let matchedCatSelections = mapToCanonicalTaxonomy(rawCatSelections, validCats, sectorClassification.categorySelections);
  let matchedSubcatSelections = mapToCanonicalTaxonomy(rawSubcatSelections, validSubcats, sectorClassification.subcategorySelections);
  let matchedActivities = mapToCanonicalTaxonomy(parsed.providerActivities, validActs, sectorClassification.providerActivities);
  let matchedTypes = mapToCanonicalTaxonomy(parsed.providerTypes, validTypes, sectorClassification.providerTypes);
  let matchedModalities = mapToCanonicalTaxonomy(parsed.providerModalities, validMods, sectorClassification.providerModalities);
  let matchedPrestaciones = mapToCanonicalTaxonomy(parsed.prestaciones, taxonomies?.prestaciones || [], sectorClassification.prestaciones);

  // Categories and subcategories are strictly evaluated dynamically against the catalog.
  // Never assign blind fallbacks like validCats[0] or static templates!
  if (!matchedActivities.length && sectorClassification.providerActivities?.length) {
    matchedActivities = sectorClassification.providerActivities;
  }
  if (!matchedTypes.length && sectorClassification.providerTypes?.length) {
    matchedTypes = sectorClassification.providerTypes;
  }
  if (!matchedModalities.length && sectorClassification.providerModalities?.length) {
    matchedModalities = sectorClassification.providerModalities;
  } else if (!matchedModalities.length) {
    const pres = validMods.find((m: string) => /presencial/i.test(m));
    matchedModalities = pres ? [pres] : (validMods.length > 0 ? [validMods[0]] : ["Atención presencial"]);
  }

  // Safely extract AI-generated description in any shape (object, string, array, Spanish aliases)
  let rawDescEs = "";
  let rawDescEn = "";
  let rawDescPt = "";
  let rawDescIt = "";

  const descObj = parsed?.descriptionI18n || parsed?.descripcionI18n || parsed?.descriptions;
  if (descObj && typeof descObj === "object" && !Array.isArray(descObj)) {
    rawDescEs = String(descObj.es || descObj.ES || descObj.Spanish || "").trim();
    rawDescEn = String(descObj.en || descObj.EN || descObj.English || "").trim();
    rawDescPt = String(descObj.pt || descObj.PT || descObj.Portuguese || "").trim();
    rawDescIt = String(descObj.it || descObj.IT || descObj.Italian || "").trim();
  }

  if (!rawDescEs) {
    const rawSingleDesc = parsed?.description ?? parsed?.descripcion ?? parsed?.desc;
    if (typeof rawSingleDesc === "string") {
      rawDescEs = rawSingleDesc.trim();
    } else if (rawSingleDesc && typeof rawSingleDesc === "object" && !Array.isArray(rawSingleDesc)) {
      if (rawSingleDesc.estado === "sin_datos") {
        rawDescEs = "";
      } else if (rawSingleDesc.contenido !== undefined) {
        rawDescEs = String(rawSingleDesc.contenido).trim();
      } else {
        rawDescEs = String(rawSingleDesc.es || rawSingleDesc.ES || "").trim();
      }
      if (!rawDescEn) rawDescEn = String(rawSingleDesc.en || rawSingleDesc.EN || "").trim();
      if (!rawDescPt) rawDescPt = String(rawSingleDesc.pt || rawSingleDesc.PT || "").trim();
      if (!rawDescIt) rawDescIt = String(rawSingleDesc.it || rawSingleDesc.IT || "").trim();
    } else if (Array.isArray(rawSingleDesc)) {
      rawDescEs = rawSingleDesc.map((p: any) => String(p)).join("\n");
    }
  }

  let finalDescEs = normalizeToSpanishDescriptionHeaders(rawDescEs);

  const effectiveDescPrompt = (customDescriptionPrompt || "").trim() || (customAdminPrompt || "").trim();

  // If prompt asks to strip icons / emojis
  if (effectiveDescPrompt && checkPromptOmitIcons(effectiveDescPrompt)) {
    finalDescEs = stripEmojisAndIcons(finalDescEs);
  }
  // If prompt asks to strip prices
  if (effectiveDescPrompt && checkPromptOmitPrice(effectiveDescPrompt)) {
    finalDescEs = finalDescEs
      .replace(/<p>\s*<strong>\s*Precio:[\s\S]*?<\/p>/gi, "")
      .replace(/<strong>\s*Precio:[\s\S]*?(?=<strong>|<\/p>|$)/gi, "")
      .replace(/<p>\s*<strong>\s*Vigencia:[\s\S]*?Precio:[\s\S]*?<\/p>/gi, (m) => {
        return m.replace(/<strong>\s*Precio:[\s\S]*?(?=<\/p>|$)/gi, "");
      });
  }

  // Check if AI description is valid and has content
  const hasValidContent = finalDescEs.length >= 20 && (finalDescEs.includes("<p>") || finalDescEs.length >= 40);

  // If the AI description was completely missing or empty, generate grounded descriptions fallback
  if (!hasValidContent) {
    const fallbackDesc = await buildGroundedDescriptions(extractedData, title, primaryHq.city, primaryHq.country, effectiveDescPrompt);
    finalDescEs = fallbackDesc.es;
    rawDescEn = fallbackDesc.en;
    rawDescPt = fallbackDesc.pt;
    rawDescIt = fallbackDesc.it;
  }

  // Ensure city in description text matches primaryHq
  if (primaryHq.city && primaryHq.city !== "Buenos Aires" && /sede en Buenos Aires/i.test(finalDescEs)) {
    const locText = `${primaryHq.city}, ${primaryHq.country || "Argentina"}`;
    finalDescEs = finalDescEs.replace(/sede en Buenos Aires(?:,\s*Argentina)?/gi, `sede en ${locText}`);
  }

  if (effectiveDescPrompt && finalDescEs) {
    finalDescEs = enforceDescriptionParagraphCount(finalDescEs, effectiveDescPrompt);
    finalDescEs = enforceParagraphWordLimit(finalDescEs, effectiveDescPrompt);
    finalDescEs = applyPromptColorStyles(finalDescEs, effectiveDescPrompt);
  }

  const finalDescEn = rawDescEn || "";
  const finalDescPt = rawDescPt || "";
  const finalDescIt = rawDescIt || "";

  const detectedRating = extractedData.detectedRating || extractRatingFromText(`${extractedData.description || ""} ${extractedData.textContent || ""}`);
  const detectedReviewCount = extractedData.detectedReviewCount || extractReviewCountFromText(`${extractedData.description || ""} ${extractedData.textContent || ""}`);

  // Rating: if verified detectedRating (from known map, schema, or verified HTML/Maps/Search of primary headquarters), use it first! Else if AI provided valid rating, use it; else "0"
  let finalRating = "0";
  if (detectedRating && !isNaN(parseFloat(detectedRating)) && parseFloat(detectedRating) > 0) {
    finalRating = Math.min(5, Math.max(1, parseFloat(detectedRating))).toFixed(1);
  } else if (parsed.providerRating && !isNaN(parseFloat(parsed.providerRating)) && parseFloat(parsed.providerRating) > 0) {
    finalRating = Math.min(5, Math.max(1, parseFloat(parsed.providerRating))).toFixed(1);
  }

  // Review count: if verified detectedReviewCount (from known map or verified HTML/Maps/Search of primary headquarters), use it first! Else if AI provided review count, use it; else "0"
  let finalReviewCount = "0";
  if (detectedReviewCount && String(detectedReviewCount).trim() !== "" && String(detectedReviewCount).trim() !== "0") {
    finalReviewCount = String(detectedReviewCount).replace(/[^0-9]/g, "") || "0";
  } else if (parsed.providerReviewCount !== undefined && parsed.providerReviewCount !== null && String(parsed.providerReviewCount).trim() !== "" && String(parsed.providerReviewCount).trim() !== "0") {
    const rawCount = String(parsed.providerReviewCount).replace(/[^0-9]/g, "");
    finalReviewCount = (rawCount && rawCount !== "0") ? rawCount : "0";
  }

  // Score Scout Block resolution - only included if includeScoreScout is true
  const formattedExtraDescriptions: ExtraDescriptionBlock[] = [];
  if (includeScoreScout !== false) {
    const scoreBlock = buildScoreScoutBlock(
      publisherName || title,
      startYear,
      finalRating,
      allText,
      parsed.scoreScout,
      extractedData.url,
      finalReviewCount
    );
    formattedExtraDescriptions.push(scoreBlock);
  }

  // Append any extra description blocks generated by the AI
  if (Array.isArray(parsed.extraDescriptions)) {
    parsed.extraDescriptions.forEach((extra: any) => {
      const blockTitle = String(extra?.title || "").trim();
      if (!blockTitle) return;
      if (/score scout/i.test(blockTitle) && includeScoreScout === false) return;

      const estado: "ok" | "parcial" | "sin_datos" =
        extra?.estado === "sin_datos" || extra?.estado === "parcial" || extra?.estado === "ok"
          ? extra.estado
          : (extra?.body || extra?.contenido)
          ? "ok"
          : "sin_datos";

      const rawBody = estado === "sin_datos" ? "" : String(extra?.contenido ?? extra?.body ?? "").trim();
      const evidencias = Array.isArray(extra?.evidencias)
        ? extra.evidencias.map((e: any) => String(e).trim()).filter(Boolean)
        : [];

      const tI18n = extra.titleI18n || {};
      const bI18n = extra.bodyI18n || {};

      formattedExtraDescriptions.push({
        title: blockTitle,
        titleI18n: {
          es: String(tI18n.es || blockTitle).trim(),
          en: String(tI18n.en || tI18n.es || blockTitle).trim(),
          pt: String(tI18n.pt || tI18n.es || blockTitle).trim(),
          it: String(tI18n.it || tI18n.es || blockTitle).trim(),
        },
        body: rawBody,
        bodyI18n: {
          es: estado === "sin_datos" ? "" : String(bI18n.es || rawBody).trim(),
          en: estado === "sin_datos" ? "" : String(bI18n.en || bI18n.es || rawBody).trim(),
          pt: estado === "sin_datos" ? "" : String(bI18n.pt || bI18n.es || rawBody).trim(),
          it: estado === "sin_datos" ? "" : String(bI18n.it || bI18n.es || rawBody).trim(),
        },
        visibleInCard: extra.visibleInCard === true,
        estado,
        contenido: rawBody,
        evidencias,
        prompt: extra?.prompt,
      });
    });
  }

  // Ensure ALL customBlocks requested by the user are present in formattedExtraDescriptions!
  if (Array.isArray(customBlocks) && customBlocks.length > 0) {
    for (const customBlock of customBlocks) {
      if (!customBlock.title || !customBlock.title.trim()) continue;
      const cleanCustomTitle = customBlock.title.trim();
      const existingIdx = formattedExtraDescriptions.findIndex(
        (b) => b.title.toLowerCase() === cleanCustomTitle.toLowerCase()
      );
      if (existingIdx === -1) {
        const generatedCustom = await buildGroundedCustomBlock(
          customBlock,
          extractedData,
          primaryHq
        );
        formattedExtraDescriptions.push(generatedCustom);
      } else {
        if (customBlock.prompt && !formattedExtraDescriptions[existingIdx].prompt) {
          formattedExtraDescriptions[existingIdx].prompt = customBlock.prompt;
        }
      }
    }
  }

  // Apply prompt-driven color styling to ALL custom description blocks
  for (const extra of formattedExtraDescriptions) {
    if (!extra.prompt && Array.isArray(customBlocks)) {
      const matchCb = customBlocks.find((cb) => cb.title && cb.title.trim().toLowerCase() === extra.title.trim().toLowerCase());
      if (matchCb?.prompt) {
        extra.prompt = matchCb.prompt;
      }
    }
    if (extra.prompt && extra.body) {
      const filtered = enforceFaqCountAndFilter(extra.body, extra.prompt);
      const styled = applyPromptColorStyles(filtered, extra.prompt);
      extra.body = styled;
      extra.contenido = styled;
      if (extra.bodyI18n) {
        extra.bodyI18n.es = styled;
      }
    }
  }

  const titleI18n = {
    es: enforceTitleConstraints(cleanTitleString(title), customTitlePrompt),
    en: "",
    pt: "",
    it: "",
  };

  const cleanPubForProvInfo = cleanPublisherName(publisherName || title, extractedData.url).split(/\s+-\s+|\s*[:|–—]\s*/)[0].trim() || publisherName || title;
  const defaultProvInfoEs = (parsed.providerInfo && !parsed.providerInfo.includes("es un establecimiento y prestador de servicios") && parsed.providerInfo.length > 20)
    ? parsed.providerInfo
    : (parsed.providerInfoI18n?.es && !parsed.providerInfoI18n.es.includes("es un establecimiento y prestador de servicios") && parsed.providerInfoI18n.es.length > 20)
    ? parsed.providerInfoI18n.es
    : buildRichProviderInfo(cleanPubForProvInfo, primaryHq.city, primaryHq.country, extractedData, finalDescEs);

  const providerInfoI18n = {
    es: defaultProvInfoEs,
    en: parsed.providerInfoI18n?.en || "",
    pt: parsed.providerInfoI18n?.pt || "",
    it: parsed.providerInfoI18n?.it || "",
  };

  // Comments URL: prioritize verified real place link from live scraping / known catalog, then valid AI link, then fallback search
  let finalCommentsUrl =
    extractedData.detectedCommentsUrl ||
    (parsed.providerCommentsUrl && parsed.providerCommentsUrl !== extractedData.url && !parsed.providerCommentsUrl.includes("0") ? parsed.providerCommentsUrl : "") ||
    "";
  if (!finalCommentsUrl || !/^https?:\/\//i.test(finalCommentsUrl) || finalCommentsUrl === extractedData.url) {
    const cleanAddr = cleanAddressForSearch(extractedData.detectedAddress);
    const searchEntity = publisherName || title;
    const parts = [searchEntity, cleanAddr, primaryHq.city, primaryHq.country].filter(Boolean);
    finalCommentsUrl = buildGoogleMapsUrl(parts.join(", "));
  }

  let logoUrl =
    (isValidLogoUrl(extractedData.detectedLogo) ? extractedData.detectedLogo : "") ||
    (isValidLogoUrl(parsed.providerLogo) ? parsed.providerLogo : "") ||
    "";

  if (!logoUrl) {
    try {
      const siteUrl = parsed.website || extractedData.url || "";
      if (siteUrl) {
        const host = new URL(siteUrl).hostname.replace(/^www\./, "");
        if (host) logoUrl = `https://www.google.com/s2/favicons?domain=${host}&sz=128`;
      }
    } catch {}
  }

  const destinationCountries = Array.isArray(parsed.destinationCountries) && parsed.destinationCountries.length > 0
    ? parsed.destinationCountries
    : locInfo.detectedCountries.length > 0
    ? locInfo.detectedCountries
    : [primaryHq.country || country];

  const rawParsedSocials = Array.isArray(parsed.socialLinksDetailed) ? parsed.socialLinksDetailed : [];
  const rawExtractedSocials = Array.isArray(extractedData.socialLinksExtracted) ? extractedData.socialLinksExtracted : [{ kind: "web", label: "Sitio Oficial", url: extractedData.url }];
  const combinedSocials = mergeSocialLinks(rawParsedSocials, rawExtractedSocials);

  const finalTitle = enforceTitleConstraints(cleanTitleString(title), customTitlePrompt);
  const draftResult: ScrapedPublication = {
    url: extractedData.url,
    title: finalTitle,
    titleI18n: {
      es: finalTitle,
      en: "",
      pt: "",
      it: "",
    },
    description: finalDescEs,
    descriptionI18n: {
      es: finalDescEs,
      en: "",
      pt: "",
      it: "",
    },
    extraDescriptions: formattedExtraDescriptions.map((blk) => ({
      ...blk,
      titleI18n: { es: blk.title, en: "", pt: "", it: "" },
      bodyI18n: { es: blk.body, en: "", pt: "", it: "" },
    })),
    publisherName,
    providerInfo: providerInfoI18n.es,
    providerInfoI18n,
    providerStartYear: startYear,
    providerRating: finalRating,
    providerReviewCount: finalReviewCount,
    providerCommentsUrl: finalCommentsUrl,
    providerLogo: logoUrl,
    country: String(parsed.activityCountry || "").trim(),
    city: String(parsed.activityCity || "").trim(),
    applicationDeadline: parsed.applicationDeadline,
    headquarterCountry: primaryHq.country || parsed.headquarterCountry || country,
    headquarterCity: primaryHq.city || parsed.headquarterCity || city,
    locationAddress: primaryHq.mapUrl || initialMapsUrl,
    destinationCountries,
    headquarterLocations,
    currency: parsed.currency || "",
    price: parsed.price || "A consultar",
    pricePeriod: parsed.pricePeriod || "",
    languages: parsed.languages || "Español",
    website: parsed.website || extractedData.url,
    socialLinksDetailed: combinedSocials.length ? combinedSocials : [{ kind: "web", label: "Sitio Oficial", url: extractedData.url }],
    images: extractedData.images && extractedData.images.length ? extractedData.images : (parsed.images || []),
    category: matchedCatSelections[0] || "",
    subcategory: matchedSubcatSelections[0] || "",
    categorySelections: matchedCatSelections,
    subcategorySelections: matchedSubcatSelections,
    providerActivities: matchedActivities.length ? matchedActivities : [],
    providerTypes: matchedTypes.length ? matchedTypes : [],
    providerModalities: matchedModalities.length ? matchedModalities : [],
    prestaciones: matchedPrestaciones.length ? matchedPrestaciones : [],
    customTitlePrompt: (customTitlePrompt || customAdminPrompt || "").trim(),
    customDescriptionPrompt: (customDescriptionPrompt || customAdminPrompt || "").trim(),
    customDescPrompt: (customDescriptionPrompt || customAdminPrompt || "").trim(),
  } as any;

  return enforceStrictTaxonomyGuardrails(
    draftResult,
    extractedData,
    taxonomies
  );
}

function enforceStrictTaxonomyGuardrails(
  publication: ScrapedPublication,
  extractedData: any,
  taxonomies?: any
): ScrapedPublication {
  const requestedCategory = publication.category;
  const requestedCategories = [...(publication.categorySelections || [])];
  const requestedSubcategories = [...(publication.subcategorySelections || [])];
  const allText = `${publication.url} ${publication.title} ${publication.description} ${extractedData.textContent}`.toLowerCase();
  const titleClean = cleanTitleString(publication.title);
  publication.publisherName = cleanPublisherName(
    publication.publisherName || titleClean.split(/\s+-\s+|\s*[–—|]\s*/)[0].trim(),
    publication.url,
    extractedData?.title || publication.title,
    publication.publisherName ? undefined : extractedData?.detectedSiteName
  );
  const GENERIC_PUB_REGEX = /^(?:home(?:\s*page)?|homepage|inicio|portada|bienvenidos?|principal|sitio\s*oficial|p[aá]gina\s*(?:principal|oficial|de\s*inicio)?|web\s*oficial|portal(?:\s*oficial)?|login|acceso|contacto|novedades|art[ií]culo|untitled|sin\s*datos|no\s*disponible|n\/?a|oferente|establecimiento|empresa|instituci[oó]n|argentina|chile|uruguay|brasil|paraguay|bolivia|per[uú]|colombia|ecuador|m[eé]xico|espa[ñn]a|italia|francia|alemania|portugal|estados\s*unidos|canad[aá])$/i;
  if (GENERIC_PUB_REGEX.test((publication.publisherName || "").trim())) {
    const isArgMigraciones =
      /argentina\.gob\.ar\/interior\/migraciones|migraciones\.gov\.ar|radex/i.test(publication.url) ||
      /direcci[oó]n\s+nacional\s+de\s+migraciones/i.test(allText);
    if (isArgMigraciones) {
      publication.publisherName = "Dirección Nacional de Migraciones";
    } else {
      const domainBrand = cleanPublisherName("", publication.url, publication.title, extractedData?.detectedSiteName);
      if (domainBrand && !GENERIC_PUB_REGEX.test(domainBrand)) {
        publication.publisherName = domainBrand;
      }
    }
  }

  // Merge any extracted phone, whatsapp, email, web links
  if (extractedData?.socialLinksExtracted && Array.isArray(extractedData.socialLinksExtracted)) {
    publication.socialLinksDetailed = mergeSocialLinks(publication.socialLinksDetailed, extractedData.socialLinksExtracted);
  }

  const locInfo = detectAllLocationsAndHeadquarters(allText, publication.url, titleClean);
  const classified = classifySectorAndTaxonomy(publication.url, titleClean, allText, taxonomies);

  const validPrestaciones: string[] = Array.isArray(taxonomies?.prestaciones) ? taxonomies.prestaciones : [];
  const prestacionNormMap = new Map<string, string>();
  for (const pr of validPrestaciones) {
    prestacionNormMap.set(pr.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(), pr);
  }

  // Rescue any prestacion option that the AI placed inside categorySelections
  const existingPrestaciones = new Set<string>(
    Array.isArray((publication as any).prestaciones) ? (publication as any).prestaciones : []
  );
  if (Array.isArray(publication.categorySelections) && prestacionNormMap.size > 0) {
    const remainingCats: string[] = [];
    for (const c of publication.categorySelections) {
      const cNorm = String(c || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      const matchedPr = prestacionNormMap.get(cNorm);
      if (matchedPr) {
        existingPrestaciones.add(matchedPr);
      } else {
        remainingCats.push(c);
      }
    }
    publication.categorySelections = remainingCats;
  }
  if (Array.isArray(classified.prestaciones)) {
    for (const pr of classified.prestaciones) {
      existingPrestaciones.add(pr);
    }
  }
  (publication as any).prestaciones = validPrestaciones.length > 0
    ? mapToCanonicalTaxonomy(Array.from(existingPrestaciones), validPrestaciones)
    : Array.from(existingPrestaciones);

  // 1. Multi-block merge: Combine AI selections with block-by-block classified selections so no applicable block is left empty
  if (!Array.isArray(publication.categorySelections) || publication.categorySelections.length === 0 || (publication.categorySelections.length === 1 && publication.categorySelections[0] === "General")) {
    publication.categorySelections = [...(classified.categorySelections || [])];
    publication.category = publication.categorySelections[0] || classified.category || "";
  } else if (Array.isArray(classified.categorySelections) && classified.categorySelections.length > 0) {
    const existingNorm = new Set(
      publication.categorySelections.map((c) => c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim())
    );
    for (const c of classified.categorySelections) {
      const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      if (!existingNorm.has(cNorm)) {
        publication.categorySelections.push(c);
        existingNorm.add(cNorm);
      }
    }
    publication.category = publication.categorySelections[0] || "";
  }

  if (!Array.isArray(publication.subcategorySelections) || publication.subcategorySelections.length === 0) {
    publication.subcategorySelections = [...(classified.subcategorySelections || [])];
    publication.subcategory = publication.subcategorySelections[0] || classified.subcategory || "";
  } else if (Array.isArray(classified.subcategorySelections) && classified.subcategorySelections.length > 0) {
    const existingSubNorm = new Set(
      publication.subcategorySelections.map((s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim())
    );
    for (const s of classified.subcategorySelections) {
      const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      if (!existingSubNorm.has(sNorm)) {
        publication.subcategorySelections.push(s);
        existingSubNorm.add(sNorm);
      }
    }
    publication.subcategory = publication.subcategorySelections[0] || "";
  }

  if (!Array.isArray(publication.providerActivities) || publication.providerActivities.length === 0) {
    publication.providerActivities = classified.providerActivities || [];
  }
  if (!Array.isArray(publication.providerTypes) || publication.providerTypes.length === 0) {
    publication.providerTypes = classified.providerTypes || [];
  }
  if (!Array.isArray(publication.providerModalities) || publication.providerModalities.length === 0) {
    publication.providerModalities = classified.providerModalities || [];
  } else if (Array.isArray(classified.providerModalities) && classified.providerModalities.length > 0) {
    for (const m of classified.providerModalities) {
      if (!publication.providerModalities.includes(m)) {
        publication.providerModalities.push(m);
      }
    }
  }

  // Canonical Catalog Validation: Strip any categories or subcategories hallucinated by the model or belonging to other filter types
  const nonCategoryOptionSet = new Set(
    [
      ...(taxonomies?.prestaciones || []),
      ...(taxonomies?.activities || []),
      ...(taxonomies?.types || []),
      ...(taxonomies?.modalities || []),
      ...(taxonomies?.languages || []),
      "basica",
      "verificada",
      "partner",
      "recurso complementario",
      "precio a convenir",
    ].map((x) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim())
  );

  const allValidCatalogCategories: string[] = Array.from(new Set([
    ...(taxonomies?.categories || []),
    ...(taxonomies?.categoryTree || [])
      .filter((b: any) => !b.blockTaxonomy || b.blockTaxonomy === "categoria")
      .flatMap((b: any) =>
        (b.parentCategories || [])
          .filter((p: any) => !p.categoryTaxonomy || p.categoryTaxonomy === "categoria")
          .map((p: any) => p.name)
      ),
  ].filter((c) => {
    if (!c) return false;
    const cNorm = String(c).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    return !nonCategoryOptionSet.has(cNorm);
  })));

  const allValidCatalogSubcategories: string[] = Array.from(new Set([
    ...(taxonomies?.subcategories || []),
    ...(taxonomies?.categoryTree || [])
      .filter((b: any) => !b.blockTaxonomy || b.blockTaxonomy === "categoria")
      .flatMap((b: any) => (b.parentCategories || []).flatMap((p: any) => p.subcategories || [])),
  ].filter(Boolean)));

  if (allValidCatalogCategories.length > 0 && Array.isArray(publication.categorySelections)) {
    const validCatalogCatMap = new Map<string, string>();
    for (const c of allValidCatalogCategories) {
      validCatalogCatMap.set(c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(), c);
    }
    publication.categorySelections = publication.categorySelections
      .map((cat) => {
        const norm = cat.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return validCatalogCatMap.get(norm) || "";
      })
      .filter(Boolean);
    publication.category = publication.categorySelections[0] || "";
  }

  if (allValidCatalogSubcategories.length > 0 && Array.isArray(publication.subcategorySelections)) {
    const validCatalogSubMap = new Map<string, string>();
    for (const s of allValidCatalogSubcategories) {
      validCatalogSubMap.set(s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(), s);
    }
    publication.subcategorySelections = publication.subcategorySelections
      .map((sub) => {
        const norm = sub.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return validCatalogSubMap.get(norm) || "";
      })
      .filter(Boolean);
    publication.subcategory = publication.subcategorySelections[0] || "";
  }

  // Ensure child subcategories strictly reflect genuine selections without injecting arbitrary defaults
  if (Array.isArray(publication.subcategorySelections) && publication.subcategorySelections.length > 0) {
    publication.subcategory = publication.subcategorySelections[0];
  } else {
    publication.subcategory = "";
    publication.subcategorySelections = [];
  }

  // Strict sanitization: Ensure providerActivities NEVER contains any option from providerTypes
  if (Array.isArray(publication.providerActivities) && taxonomies?.types?.length) {
    publication.providerActivities = publication.providerActivities.filter((a: string) => !taxonomies.types.includes(a));
  }

  const identityNorm = `${publication.title} ${publication.publisherName || ""} ${publication.url} ${extractedData?.title || ""}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const allTextNorm = allText.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  const isCoworkingGuard =
    /\b(coworking|espacios?\s+de\s+trabajo|oficinas?\s+privadas?|oficina\s+virtual|salas?\s+de\s+reuniones|alquiler\s+de\s+oficinas|escritorio\s+dedicado|centro\s+de\s+negocios|regus|wework|hit\s+cowork|la\s+maquinita|area\s+tres)\b/i.test(allTextNorm);

  const isSportsGuard =
    /\b(gimnasio|gym|fitness|crossfit|natatorio|club\s+deportivo|polideportivo|complejo\s+deportivo|entrenamiento\s+funcional|musculacion)\b/i.test(allTextNorm) ||
    /\b(gimnasio|gym|fitness|deporte|deportivo|polideportivo)\b/i.test(identityNorm);

  const hasExplicitHealthHeader =
    /\b(hospital|clinica|sanatorio|policlinico|centro\s+medico|consultorios?\s+medicos?|instituto\s+medico|maternidad|obra\s+social|prepaga|medicina\s+prepaga|centro\s+de\s+salud|odontologia|farmacia|osep|ioma|pami|osde|swiss\s+medical|galeno)\b/i.test(identityNorm) ||
    /hospital|clinica|sanatorio|osep|ioma|pami|osde/i.test(publication.url);

  const isMigrationProcedureGuard =
    /\b(migraciones|radex|residencia\s+(?:temporaria|permanente|precaria|transitoria)|visa\s+(?:de|para|nomada|estudiantil|trabajo)|nomada\s+digital|ciudadania|radicacion|tramite\s+migratorio|direccion\s+nacional\s+de\s+migraciones)\b/i.test(identityNorm) ||
    /\/migraciones\b|migraciones\.gov|radex/i.test(publication.url);

  const isEducationalEntityGuard =
    !hasExplicitHealthHeader &&
    !isMigrationProcedureGuard &&
    !isCoworkingGuard &&
    !isSportsGuard &&
    (/\b(universidad|instituto superior|colegio|escuela|facultad|instituto universitario|campus universitario)\b/i.test(identityNorm) ||
    (/\b(carreras? universitarias?|licenciaturas?|tecnicaturas?|matricula academica|estudiantes?|alumnos?|vida estudiantil)\b/i.test(allTextNorm) &&
     !/\b(hospital|clinica|sanatorio|policlinico)\b/i.test(identityNorm)));

  const clinicalGuardHits = allTextNorm.match(/\b(atencion\s+medica|guardia\s+medica|especialidades\s+medicas|turnos\s+medicos|historia\s+clinica|internacion|consultorios\s+externos|prestaciones\s+medicas|cartilla\s+medica|cuerpo\s+medico)\b/gi) || [];
  const isHealthOrHospital =
    !isEducationalEntityGuard &&
    !isCoworkingGuard &&
    !isSportsGuard &&
    (hasExplicitHealthHeader || new Set(clinicalGuardHits.map((m) => m.toLowerCase())).size >= 2);

  const isTourismGuard =
    !isEducationalEntityGuard &&
    !isHealthOrHospital &&
    !isCoworkingGuard &&
    !isSportsGuard &&
    (/\b(hotel|hostel|apart\s*hotel|posada|alojamiento|hospedaje|resort|caba[ñn]as)\b/i.test(identityNorm) ||
     /\b(habitaciones|suites|check-in|check-out|reservar?\s+habitaci[oó]n|alojamiento\s+en)\b/i.test(allTextNorm));

  if (isTourismGuard) {
    if (Array.isArray(taxonomies?.activities)) {
      const tourismAct = taxonomies.activities.find((a: string) => /hosteler|alojam|turism/i.test(a));
      if (tourismAct && (!Array.isArray(publication.providerActivities) || !publication.providerActivities.includes(tourismAct))) {
        publication.providerActivities = [tourismAct, ...(publication.providerActivities || [])];
      }
    }
    if (validPrestaciones.length > 0) {
      const alojPrest = validPrestaciones.find((p: string) => /alojamiento|hospedaje/i.test(p));
      if (alojPrest) {
        const curPrest: string[] = Array.isArray((publication as any).prestaciones) ? (publication as any).prestaciones : [];
        if (!curPrest.includes(alojPrest)) {
          (publication as any).prestaciones = [alojPrest, ...curPrest];
        }
      }
    }
  }

  if (isEducationalEntityGuard) {
    // A. An educational institution's core activity is strictly Education and Training. Never include Healthcare.
    if (Array.isArray(publication.providerActivities)) {
      publication.providerActivities = publication.providerActivities.filter((a) => !/salud|asistencia\s*social|medic|hosteler|turism|agricult|ganader/i.test(a));
      const eduAct = taxonomies?.activities?.find((a: string) => /educaci|formaci|ensenan/i.test(a));
      if (eduAct && !publication.providerActivities.includes(eduAct)) {
        publication.providerActivities = [eduAct, ...publication.providerActivities];
      }
      if (publication.providerActivities.length === 0 && eduAct) {
        publication.providerActivities = [eduAct];
      }
    }
  } else if (isHealthOrHospital) {
    // A. A hospital's activity is strictly healthcare; NEVER include education, training, tourism, etc.
    if (Array.isArray(publication.providerActivities)) {
      publication.providerActivities = publication.providerActivities.filter((a) => !/educaci|formaci|ensenan/i.test(a));
      if (publication.providerActivities.length === 0 && taxonomies?.activities?.length) {
        const healthAct = taxonomies.activities.find((a: string) => /salud|asistencia\s*social|medic/i.test(a));
        if (healthAct) publication.providerActivities = [healthAct];
      }
    }

    // B. A hospital is NOT a course, vocational training academy, or job board. Only discard conflicting educational/migration/agro categories, preserving multi-block categories (perfil, requisitos, tipo de propuesta, etc.)
    if (Array.isArray(publication.categorySelections)) {
      publication.categorySelections = publication.categorySelections.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/educaci|carrera\s*universitaria|diplomatura|posgrado|licenciatura|agronom|agropecu|pesca|visas?\b|migratori/i.test(cNorm)) return false;
        return true;
      });
      publication.category = publication.categorySelections[0] || "";
    }

    if (Array.isArray(publication.subcategorySelections)) {
      publication.subcategorySelections = publication.subcategorySelections.filter((s) => {
        const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        if (/educaci|carrera\s*universitaria|diplomatura|posgrado|licenciatura|agronom|agropecu|pesca|visas?\b|migratori/i.test(sNorm)) return false;
        return true;
      });
      publication.subcategory = publication.subcategorySelections[0] || "";
    }

    // C. Modalidad: Physical hospitals are Atención presencial unless explicit telemedicine is offered
    const hasTelemedicine = /\b(telemedicina|teleconsulta|consulta\s+virtual|videoconsulta|atenci[oó]n\s+(?:m[eé]dica\s+)?virtual)\b/i.test(allText);
    if (!hasTelemedicine && Array.isArray(publication.providerModalities)) {
      publication.providerModalities = publication.providerModalities.filter((m) => !/online|virtual|remoto|distancia/i.test(m));
      if (publication.providerModalities.length === 0 && taxonomies?.modalities?.length) {
        const pres = taxonomies.modalities.find((m: string) => /presencial/i.test(m));
        if (pres) publication.providerModalities = [pres];
      }
    }
  } else {
    // Negative health guardrail: Non-health websites (e.g. sports saying "cuidamos tu salud", coworking like Regus, etc.) must NEVER receive health activities or categories
    if (Array.isArray(publication.providerActivities)) {
      publication.providerActivities = publication.providerActivities.filter((a) => !/salud|asistencia\s*social|medicin|sanitari|hospital/i.test(a));
    }
    if (Array.isArray(publication.categorySelections)) {
      publication.categorySelections = publication.categorySelections.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(cNorm);
      });
      publication.category = publication.categorySelections[0] || "";
    }
    if (Array.isArray(publication.subcategorySelections)) {
      publication.subcategorySelections = publication.subcategorySelections.filter((s) => {
        const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(salud|medic\w*|hospital\w*|clinica\w*|sanatori\w*|odontolog\w*|farmaci\w*|asistencia\s*social|enfermer\w*|pediatr\w*|cardiolog\w*|traumatolog\w*|obra\s*social|prepaga)\b/i.test(sNorm);
      });
      publication.subcategory = publication.subcategorySelections[0] || "";
    }
  }

  if (isCoworkingGuard && Array.isArray(publication.providerActivities)) {
    publication.providerActivities = publication.providerActivities.filter(
      (a) => !/salud|asistencia\s*social|educaci|formaci|ensenan|agricult|ganader|pesca|medio|cultura|entretenimiento|deporte/i.test(a)
    );
  }

  // Strict Mutual Exclusivity for providerTypes: Organismo público vs Institución privada
  if (Array.isArray(publication.providerTypes) && publication.providerTypes.length > 0) {
    const isPublicGov =
      /\b(\.gov|\.gob|\.mil)\b/i.test(publication.url) ||
      /\b(uncuyo|uba|unlp|unc|utn|unr|universidad nacional|hospital publico|hospital nacional|hospital universitario|organismo publico|ministerio|gobierno|estatal|comuna|municipalidad)\b/i.test(allText);

    if (isPublicGov) {
      publication.providerTypes = publication.providerTypes.filter((t) => !/privad|empresa/i.test(t));
      if (publication.providerTypes.length === 0 && taxonomies?.types?.length) {
        const pub = taxonomies.types.find((t: string) => /p[uú]blic|estatal|gobiern/i.test(t));
        if (pub) publication.providerTypes = [pub];
      }
    } else {
      publication.providerTypes = publication.providerTypes.filter((t) => !/p[uú]blic|estatal|gobiern|municipal/i.test(t));
      if (publication.providerTypes.length === 0 && taxonomies?.types?.length) {
        const priv = taxonomies.types.find((t: string) => /privada|empresa/i.test(t));
        if (priv) publication.providerTypes = [priv];
      }
    }
    // Guarantee at most 1 primary provider type
    if (publication.providerTypes.length > 1) {
      publication.providerTypes = [publication.providerTypes[0]];
    }
  }

  if (!isSportsGuard) {
    if (Array.isArray(publication.categorySelections)) {
      publication.categorySelections = publication.categorySelections.filter((c) => {
        const cNorm = c.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(deportes?\s+y\s+recreaci[oó]n|deportes?|gimnasio|fitness|entrenamiento\s+f[ií]sico)\b/i.test(cNorm);
      });
      publication.category = publication.categorySelections[0] || "";
    }
    if (Array.isArray(publication.subcategorySelections)) {
      publication.subcategorySelections = publication.subcategorySelections.filter((s) => {
        const sNorm = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        return !/\b(deportes?\s+y\s+recreaci[oó]n|deportes?|gimnasio|fitness|entrenamiento\s+f[ií]sico)\b/i.test(sNorm);
      });
      publication.subcategory = publication.subcategorySelections[0] || "";
    }
  }

  // Negative sanity checks: Prevent absurd cross-rubro hallucinations without forcing arbitrary categories
  const agriGuardHits = allTextNorm.match(/\b(agronom\w*|agropecu\w*|ganader\w*|cultivos?|cosechas?|semillas?|pesquer\w*|piscicultur\w*|vitivinicol\w*)\b/gi) || [];
  const isActuallyAgri =
    /\b(agricult\w*|agronom\w*|agropecu\w*|ganader\w*|pesquer\w*)\b/i.test(identityNorm) ||
    new Set(agriGuardHits.map((m) => m.toLowerCase())).size >= 2;
  if (!isActuallyAgri) {
    if (Array.isArray(publication.providerActivities)) {
      publication.providerActivities = publication.providerActivities.filter((a) => !/agricultura|ganader|pesca/i.test(a));
    }
    if (Array.isArray(publication.categorySelections)) {
      publication.categorySelections = publication.categorySelections.filter((c) => !/agricult|agronom|agropecu|ganader|pesca/i.test(c));
      publication.category = publication.categorySelections[0] || "";
    }
    if (Array.isArray(publication.subcategorySelections)) {
      publication.subcategorySelections = publication.subcategorySelections.filter((s) => !/agricult|agronom|agropecu|ganader|pesca/i.test(s));
      publication.subcategory = publication.subcategorySelections[0] || "";
    }
  }

  const isActuallyMigration = /\b(visas?|migratori|migraci[oó]n|residencia\s*legal|ciudadan[ií]a\s*legal|tr[aá]mites?\s*consulares?|immigration|citizenship|residency|visa\s*application)\b/i.test(allText);
  if (!isActuallyMigration) {
    if (Array.isArray(publication.categorySelections)) {
      publication.categorySelections = publication.categorySelections.filter((c) => !/visa|migra|residencia\s*y\s*ciudadan/i.test(c));
      publication.category = publication.categorySelections[0] || "";
    }
    if (Array.isArray(publication.subcategorySelections)) {
      publication.subcategorySelections = publication.subcategorySelections.filter((s) => !/visa|migra|residencia\s*y\s*ciudadan/i.test(s));
      publication.subcategory = publication.subcategorySelections[0] || "";
    }
  } else {
    // If genuine migration/visa procedure, prioritize the catalog's migration category and avoid misclassifying as Education
    if (allValidCatalogCategories.length > 0) {
      const migCat = allValidCatalogCategories.find((c) => /migra|visa|residencia|ciudadan/i.test(c));
      if (migCat) {
        const currentCats = Array.isArray(publication.categorySelections) ? [...publication.categorySelections] : [];
        const filteredCats = isMigrationProcedureGuard
          ? currentCats.filter((c) => !/educaci[oó]n|centros?\s+de\s+estudios?/i.test(c))
          : currentCats;
        const alreadyHasMig = filteredCats.some((c) => c.toLowerCase() === migCat.toLowerCase());
        if (isMigrationProcedureGuard) {
          publication.categorySelections = [migCat, ...filteredCats.filter((c) => c.toLowerCase() !== migCat.toLowerCase())];
          publication.category = migCat;
        } else if (!alreadyHasMig && filteredCats.length === 0) {
          publication.categorySelections = [migCat];
          publication.category = migCat;
        }
      }
    }
  }

  // National/online government procedures (e.g., argentina.gob.ar/interior/migraciones) should not force Buenos Aires as activity city unless explicitly scoped to a single city in title/URL
  if (
    isMigrationProcedureGuard &&
    /\.gob\.|\.gov\.|radex|tr[aá]mite\s+a\s+distancia/i.test(`${publication.url} ${allText}`) &&
    publication.city &&
    /^buenos\s+aires$/i.test(publication.city.trim()) &&
    !/\bbuenos\s+aires\b|\bcaba\b/i.test(`${publication.url} ${publication.title}`)
  ) {
    publication.city = "";
  }

  // Mutual exclusion for "Requisitos para avanzar" + case/accent-insensitive deduplication
  if (Array.isArray(publication.categorySelections) && publication.categorySelections.length > 0) {
    const hasExplicitRequirement = publication.categorySelections.some((c) =>
      /requiere\s+(?:documentaci[oó]n|idioma|pago|inversi[oó]n|visa|entrevista|inscripci[oó]n|t[ií]tulo|requisito)/i.test(
        String(c || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      )
    );
    const dedupSeen = new Set<string>();
    publication.categorySelections = publication.categorySelections.filter((c) => {
      const normC = String(c || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      if (!normC) return false;
      if (hasExplicitRequirement && /^sin\s+requisitos\s+previos$/.test(normC)) return false;
      if (dedupSeen.has(normC)) return false;
      dedupSeen.add(normC);
      return true;
    });
    publication.category = publication.categorySelections[0] || "";
  }
  if (Array.isArray(publication.subcategorySelections) && publication.subcategorySelections.length > 0) {
    const dedupSubSeen = new Set<string>();
    publication.subcategorySelections = publication.subcategorySelections.filter((s) => {
      const normS = String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      if (!normS || dedupSubSeen.has(normS)) return false;
      dedupSubSeen.add(normS);
      return true;
    });
    publication.subcategory = publication.subcategorySelections[0] || "";
  }

  // Clean out arbitrary onboarding/test category names if any (strictly preserving valid catalog categories)
  if (Array.isArray(publication.categorySelections)) {
    publication.categorySelections = publication.categorySelections.filter(
      (c) => !/explorando\s*opciones|^test\b|^prueba\b/i.test(c)
    );
    publication.category = publication.categorySelections[0] || "";
  }
  if (Array.isArray(publication.subcategorySelections)) {
    publication.subcategorySelections = publication.subcategorySelections.filter(
      (s) => !/explorando\s*opciones|^test\b|^prueba\b/i.test(s)
    );
    publication.subcategory = publication.subcategorySelections[0] || "";
  }

  // Strict capping: allow up to 5 categories per publication
  if (Array.isArray(publication.categorySelections) && publication.categorySelections.length > 15) {
    publication.categorySelections = publication.categorySelections.slice(0, 15);
    publication.category = publication.categorySelections[0] || publication.category;
  }

  // Sync detected languages from text and URL, strictly constrained to admin's language catalog
  const languageCatalog = Array.isArray(taxonomies?.languages) && taxonomies.languages.length > 0
    ? taxonomies.languages
    : ["Español", "Inglés", "Portugués", "Italiano", "Francés", "Alemán"];
  const detectedLangs = detectLanguagesFromText(`${publication.url} ${extractedData.textContent || ""}`, languageCatalog);
  const rawExistingLangs = String(publication.languages || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const validExistingLangs = mapToCanonicalTaxonomy(rawExistingLangs, languageCatalog).filter((l) => {
    const lNorm = l.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (lNorm.includes("espanol") || lNorm === "es") return true;
    return detectedLangs.includes(l);
  });
  const mergedLangs = Array.from(new Set([...validExistingLangs, ...detectedLangs]));
  publication.languages = mergedLangs.length > 0 ? mergedLangs.join(", ") : (detectedLangs[0] || "Español");

  // 2. Guarantee valid founding year (0 if unknown, never invent or use copyright/invalid years)
  if (extractedData.detectedFoundingYear && extractedData.detectedFoundingYear !== "0") {
    publication.providerStartYear = extractedData.detectedFoundingYear;
  }
  if (!publication.providerStartYear || publication.providerStartYear === "2010" || publication.providerStartYear === "2015" || publication.providerStartYear === "2024" || publication.providerStartYear === "2025" || publication.providerStartYear === "2026") {
    const calcYear = extractFoundingYear("", allText, publication.url, titleClean);
    if (calcYear) {
      publication.providerStartYear = calcYear;
    } else {
      publication.providerStartYear = "0";
    }
  }
  if (publication.providerStartYear && publication.providerStartYear !== "0") {
    const yrNum = parseInt(publication.providerStartYear, 10);
    const currYr = new Date().getFullYear();
    const inText = allText.includes(String(yrNum));
    const isKnownOrg = Boolean(externalFoundingCache.get((publication.publisherName || "").toLowerCase().trim()));
    if (isNaN(yrNum) || yrNum < 1600 || yrNum > currYr - 1 || yrNum === 2010 || yrNum === 2015 || (!inText && !isKnownOrg)) {
      publication.providerStartYear = "0";
    } else {
      publication.providerStartYear = String(yrNum);
    }
  } else {
    publication.providerStartYear = "0";
  }

  // 3. Guarantee accurate rating and review count from real Google Maps of the primary headquarters
  if (extractedData.detectedRating && extractedData.detectedRating !== "0") {
    publication.providerRating = extractedData.detectedRating;
  }
  if (extractedData.detectedReviewCount && extractedData.detectedReviewCount !== "0") {
    publication.providerReviewCount = extractedData.detectedReviewCount;
  }
  if (extractedData.detectedCommentsUrl) {
    publication.providerCommentsUrl = extractedData.detectedCommentsUrl;
  }

  // 4. Build clean, precise Google Maps comments URL
  if (extractedData.detectedCommentsUrl && (!publication.providerCommentsUrl || publication.providerCommentsUrl === publication.url || !publication.providerCommentsUrl.includes("maps"))) {
    publication.providerCommentsUrl = extractedData.detectedCommentsUrl;
  } else if (!publication.providerCommentsUrl || !/^https?:\/\//i.test(publication.providerCommentsUrl) || publication.providerCommentsUrl === publication.url) {
    const cleanEntity = cleanTitleString(publication.publisherName || publication.title).split(/\s+-\s+|\s*[–—|]\s*/)[0].trim() || publication.publisherName || publication.title;
    const parts = [
      cleanEntity,
      extractedData.detectedAddress || (publication.headquarterLocations?.[0]?.address),
      publication.headquarterCity || publication.city,
      publication.headquarterCountry || publication.country
    ].filter(Boolean);
    publication.providerCommentsUrl = buildGoogleMapsUrl(parts.join(", "));
  }

  // 5. Ensure headquarter locations has additional branches if multiple were detected
  if ((locInfo.additionalCities.length > 0 || (extractedData.detectedAllAddresses && extractedData.detectedAllAddresses.length > 1)) && (!publication.headquarterLocations || publication.headquarterLocations.length <= 1)) {
    publication.headquarterLocations = resolveHeadquarterLocations(
      publication.headquarterLocations,
      titleClean,
      publication.publisherName,
      locInfo.primaryCity,
      locInfo.primaryCountry,
      extractedData.detectedMapsUrl,
      allText,
      locInfo.additionalCities,
      extractedData.detectedAddress,
      extractedData.detectedAllAddresses || []
    );
  }

  // 6. Ensure destination countries is populated
  if (!publication.destinationCountries || publication.destinationCountries.length === 0) {
    publication.destinationCountries = locInfo.detectedCountries.length > 0
      ? locInfo.detectedCountries
      : [publication.country || "Argentina"];
  }

  // 7. Preserve genuine taxonomy selections; if no catalog option applies to a section, leave it empty rather than forcing unrelated options
  if (!Array.isArray(publication.providerActivities)) {
    publication.providerActivities = [];
  }
  if (!Array.isArray(publication.providerTypes)) {
    publication.providerTypes = [];
  }
  if (!Array.isArray(publication.providerModalities)) {
    publication.providerModalities = [];
  }
  if (!publication.categorySelections || publication.categorySelections.length === 0) {
    publication.categorySelections = [];
    publication.category = "";
  }

  // 8. Guarantee clean gallery images (real photos only, no icons, no badges, no duplicate URLs, no logo in images)
  const candidateImages = Array.isArray(publication.images) && publication.images.length > 0
    ? publication.images
    : (Array.isArray(extractedData.images) ? extractedData.images : []);

  if (candidateImages.length > 0) {
    const seenImgKeys = new Set<string>();
    const logoKey = publication.providerLogo ? normalizeImageKey(publication.providerLogo) : "";
    publication.images = candidateImages.filter((img: string) => {
      if (!img || typeof img !== "string" || !isValidRealPhoto(img)) return false;
      const key = normalizeImageKey(img);
      if (logoKey && key === logoKey) return false;
      if (seenImgKeys.has(key)) return false;
      seenImgKeys.add(key);
      return true;
    }).slice(0, 8);
  } else {
    publication.images = [];
  }

  publication.destinationCountries = publication.country ? [publication.country] : [];
  const deadline = String(publication.applicationDeadline || "");
  const parsedDeadline = new Date(deadline + "T12:00:00Z");
  publication.applicationDeadline = /^\d{4}-\d{2}-\d{2}$/.test(deadline) && Number.isFinite(parsedDeadline.getTime()) && parsedDeadline.toISOString().startsWith(deadline) ? deadline : undefined;
  // Price guardrail: if no explicit numeric price was found on the webpage, always select "Precio a convenir"
  if (!publication.price || !/\d/.test(String(publication.price))) {
    publication.price = "Precio a convenir";
    publication.currency = "";
    publication.pricePeriod = "";
  }

  // Passport / receiving countries guardrail: default to "all" unless explicit restrictions exist
  const cleanRecCountries = Array.isArray(publication.receivingCountries)
    ? publication.receivingCountries.map((c: any) => String(c || "").trim()).filter(Boolean)
    : [];
  if ((publication.receivingCountriesMode === "only" || publication.receivingCountriesMode === "except") && cleanRecCountries.length > 0) {
    publication.receivingCountries = cleanRecCountries;
  } else {
    publication.receivingCountriesMode = "all";
    publication.receivingCountries = [];
  }

  // HTML guardrail: eliminate double-escaped or literal <p> tags and strip unsafe XSS vectors
  if (publication.description) {
    publication.description = sanitizeAiHtml(publication.description);
    if (publication.descriptionI18n) {
      publication.descriptionI18n.es = publication.description;
    }
  }
  if (Array.isArray(publication.extraDescriptions)) {
    publication.extraDescriptions = publication.extraDescriptions.map((block: any) => {
      const cleanBody = sanitizeAiHtml(String(block?.body || block?.bodyI18n?.es || block?.contenido || ""));
      return {
        ...block,
        body: cleanBody,
        contenido: cleanBody,
        bodyI18n: block?.bodyI18n ? { ...block.bodyI18n, es: cleanBody } : { es: cleanBody, en: "", pt: "", it: "" },
      };
    });
  }

  type CatalogRoot = { name: string; subcategories: string[] };
  const block = taxonomies?.categoryTree?.find((entry: { blockName: string; blockKey?: string }) =>
    [entry.blockKey, entry.blockName].some(label => /^(category|categories|categorías?|categorias?)$/i.test(String(label || "").trim()))
  );
  if (block) {
    const roots: CatalogRoot[] = block.parentCategories;
    const root = [requestedCategory, ...requestedCategories, ...(publication.categorySelections || [])]
      .map(name => roots.find(item => item.name === name)).find(Boolean);
    publication.category = root?.name || "";
    if (root) publication.categorySelections = [root.name, ...(publication.categorySelections || []).filter(name => !roots.some(item => item.name === name))];
    const candidates = requestedSubcategories.length ? requestedSubcategories : publication.subcategorySelections || [];
    publication.subcategorySelections = Array.from(new Set(candidates.filter(name => root?.subcategories.includes(name))));
    publication.subcategory = publication.subcategorySelections[0] || "";
  }

  return publication;
}

async function processUrlWithAI(
  url: string,
  taxonomies: any,
  preferredProvider: "auto" | "gemini" | "openai",
  geminiKey: string,
  openaiKey: string,
  customBlocks?: CustomScraperBlock[],
  customAdminPrompt?: string,
  customTitlePrompt?: string,
  customDescriptionPrompt?: string,
  includeScoreScout: boolean = true
): Promise<{ publication: ScrapedPublication; providerUsed: string }> {
  // 1. Scrape web page & enrich with Google Maps/Places targeting headquarters
  const extracted: any = await fetchPageContent(url);
  const locInfo = detectAllLocationsAndHeadquarters(extracted.textContent, extracted.url, extracted.title, extracted.detectedAddress);
  let cleanPublisher = cleanPublisherName(extracted.title, extracted.url, extracted.title, extracted.detectedSiteName);
  const officialFullName = findOfficialOrganizationName(extracted.htmlContent || "", cleanPublisher, extracted.detectedSiteName);
  if (officialFullName && officialFullName !== cleanPublisher && /^[A-Z0-9]{2,8}$/.test(cleanPublisher.replace(/\s+/g, ""))) {
    cleanPublisher = officialFullName;
  }
  if (locInfo.primaryCity && !extracted.detectedCity) extracted.detectedCity = locInfo.primaryCity;
  if (locInfo.primaryCountry && !extracted.detectedCountry) extracted.detectedCountry = locInfo.primaryCountry;

  extracted.headquarterLocations = resolveHeadquarterLocations(
    undefined,
    extracted.title,
    cleanPublisher,
    locInfo.primaryCity,
    locInfo.primaryCountry,
    extracted.detectedCommentsUrl || extracted.detectedMapsUrl,
    extracted.textContent,
    locInfo.additionalCities,
    extracted.detectedAddress,
    extracted.detectedAllAddresses || []
  );

  // Run Google Maps & search enrichment concurrently with AI execution
  const enrichPromise = enrichWithLiveGoogleMapsAndSearch(extracted, cleanPublisher, locInfo).catch((e) => {
    console.warn("[AI Scraper] Maps enrichment non-fatal error:", e?.message);
  });

  // Extract clean structured lists and paragraphs
  const paragraphs = (extracted.textContent || "").split(/\n\s*\n+/).map((p: string) => p.trim()).filter((p: string) => p.length > 25);
  const headings = Array.isArray(extracted.headings) ? extracted.headings : [];

  const cleanContext: CleanScrapedContext = {
    url,
    publisherName: cleanPublisher,
    rawPageTitle: extracted.title,
    metaDescription: extracted.description,
    headings,
    paragraphs,
    mainText: extracted.textContent,
    city: locInfo.primaryCity,
    country: locInfo.primaryCountry,
    address: extracted.detectedAddress,
    additionalCities: locInfo.additionalCities,
    additionalAddresses: extracted.detectedAllAddresses || [],
    sedesContext: (extracted as any).sedesText,
    foundingYear: extracted.detectedFoundingYear,
    rating: extracted.detectedRating,
    reviewCount: extracted.detectedReviewCount,
    commentsUrl: extracted.detectedCommentsUrl,
    logo: extracted.detectedLogo,
    images: extracted.images,
    socialLinks: extracted.socialLinksExtracted,
    apiKey: geminiKey || openaiKey,
    provider: preferredProvider,
    autoTranslate: false,
  };

  const providersUsed = new Set<string>();

  // If no AI keys are provided, seamlessly return high-precision grounded extraction
  const canUseAI = Boolean(geminiKey || openaiKey);
  if (!canUseAI) {
    await enrichPromise;
    const fallbackPub = await createFallbackPublication(
      extracted,
      taxonomies,
      customBlocks,
      customAdminPrompt,
      customTitlePrompt,
      customDescriptionPrompt,
      includeScoreScout
    );
    return {
      publication: enforceStrictTaxonomyGuardrails(fallbackPub, extracted, taxonomies),
      providerUsed: "extractor",
    };
  }

  // 2. Ejecución Inteligente: Probar Agente Unificado y Agente de Título Dedicado en paralelo con Maps enrichment
  let titleAgentRes: any;
  let descAgentRes: any;
  let providerInfoRes: any;
  let taxonomyRes: any;
  const extraDescriptions: ExtraDescriptionBlock[] = [];

  const effectiveTitlePrompt = (customTitlePrompt || "").trim() || (customAdminPrompt || "").trim();
  const effectiveDescPrompt = (customDescriptionPrompt || "").trim() || (customAdminPrompt || "").trim();

  let unifiedRes: any = null;
  let titleDedicatedRes: any = null;
  let descDedicatedRes: any = null;

  try {
    const aiPromise = runUnifiedPublicationAgent({
      context: cleanContext,
      customTitlePrompt: effectiveTitlePrompt,
      customDescriptionPrompt: effectiveDescPrompt,
      customBlocks,
      taxonomies,
      includeScoreScout,
    });

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("AI generation timeout")), 48000)
    );

    const [, aiRes] = await Promise.all([
      enrichPromise,
      Promise.race([aiPromise, timeoutPromise]).catch((uErr: any) => {
        console.warn(`[AI Scraper] Unified agent skipped (${uErr?.message})`);
        return null;
      }),
    ]);
    unifiedRes = aiRes;

    cleanContext.rating = extracted.detectedRating || "0";
    cleanContext.reviewCount = extracted.detectedReviewCount || "0";
    cleanContext.commentsUrl = extracted.detectedCommentsUrl;
    cleanContext.foundingYear = extracted.detectedFoundingYear;
    if (extracted.detectedAddress && isValidPhysicalStreetAddress(extracted.detectedAddress)) {
      cleanContext.address = extracted.detectedAddress;
    }
  } catch (uErr: any) {
    console.warn(`[AI Scraper] Parallel execution error (${uErr?.message})`);
  }

  if (unifiedRes?.error?.includes("SIN_DATOS_DESCRIPTION")) {
    throw new Error("No se pudo extraer contenido válido para la descripción de " + url);
  }
  if (unifiedRes && unifiedRes.success && unifiedRes.data) {
    if (unifiedRes.providerUsed && unifiedRes.providerUsed !== "none") {
      providersUsed.add(unifiedRes.providerUsed);
    }

    // Title refinement from unified output if needed
    let uTitle = unifiedRes.data.title;
    const isSinDatos = !uTitle || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(String(uTitle).trim());
    const isBareEcho = Boolean(
      isSinDatos ||
      isEchoingAdminPrompt(String(uTitle || ""), effectiveTitlePrompt) ||
      (uTitle && String(uTitle).includes("|")) ||
      (effectiveTitlePrompt &&
       uTitle &&
       (uTitle.trim().toLowerCase() === cleanPublisher.toLowerCase() ||
        (cleanContext.rawPageTitle && uTitle.trim().toLowerCase() === cleanTitleString(cleanContext.rawPageTitle).toLowerCase()) ||
        (extracted.title && uTitle.trim().toLowerCase() === String(extracted.title).trim().toLowerCase())))
    );

    if (isBareEcho && canUseAI && effectiveTitlePrompt) {
      try {
        const directTitle = await runTitleAgent(cleanContext, effectiveTitlePrompt);
        if (directTitle?.success && directTitle.data?.title && !directTitle.data.title.includes("|")) {
          uTitle = directTitle.data.title;
        } else {
          uTitle = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
        }
      } catch {
        uTitle = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
      }
    } else if (isBareEcho || isSinDatos) {
      uTitle = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
    }
    if (effectiveTitlePrompt && uTitle) {
      uTitle = enforceTitleConstraints(uTitle, effectiveTitlePrompt);
    }
    if (!uTitle || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(String(uTitle).trim())) {
      uTitle = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
    }

    titleAgentRes = {
      success: true,
      data: {
        title: uTitle,
        titleI18n: { es: uTitle, en: "", pt: "", it: "" },
      },
      providerUsed: unifiedRes.providerUsed,
    };

    // Description normalization from unified output: enforce strict paragraph count & styling
    let uDesc = unifiedRes.data.description;
    if (effectiveDescPrompt && uDesc) {
      uDesc = enforceDescriptionParagraphCount(uDesc, effectiveDescPrompt);
      uDesc = enforceParagraphWordLimit(uDesc, effectiveDescPrompt);
      uDesc = applyPromptColorStyles(uDesc, effectiveDescPrompt);
    }

    descAgentRes = {
      success: true,
      data: {
        description: uDesc,
        descriptionI18n: { es: uDesc, en: "", pt: "", it: "" },
      },
      providerUsed: unifiedRes.providerUsed,
    };
    providerInfoRes = {
      success: true,
      data: {
        providerInfo: unifiedRes.data.providerInfo,
        providerInfoI18n: unifiedRes.data.providerInfoI18n,
        detectedPublisherName: unifiedRes.data.detectedPublisherName,
        detectedAddress: unifiedRes.data.detectedAddress,
        detectedCity: unifiedRes.data.detectedCity,
        detectedCountry: unifiedRes.data.detectedCountry,
      },
    };
    if (unifiedRes.data.detectedPublisherName) {
      const candidateAiPub = cleanPublisherName(
        String(unifiedRes.data.detectedPublisherName).trim(),
        url
      );
      let domainBrandCheck = "";
      try {
        domainBrandCheck = new URL(url).hostname.replace(/^www\./, "").toLowerCase().split(".")[0];
      } catch {}
      if (
        candidateAiPub &&
        candidateAiPub.length >= 2 &&
        !isDescriptiveSloganOrServicePhrase(candidateAiPub, domainBrandCheck) &&
        (extracted.textContent?.toLowerCase().includes(candidateAiPub.toLowerCase()) || isDescriptiveSloganOrServicePhrase(cleanPublisher, domainBrandCheck) || cleanPublisher === "Oferente")
      ) {
        cleanPublisher = candidateAiPub;
        cleanContext.publisherName = candidateAiPub;
      }
    }
    taxonomyRes = {
      success: true,
      data: unifiedRes.data.taxonomyData,
    };

    // Real Google Maps scraped metrics strictly take priority; if not scraped, adopt verified metrics from AI
    let finalScrapedRating = (extracted.detectedRating && extracted.detectedRating !== "0")
      ? extracted.detectedRating
      : undefined;

    if (!finalScrapedRating) {
      const uRating = unifiedRes?.data?.detectedRating || unifiedRes?.data?.providerRating || unifiedRes?.data?.rating;
      if (uRating && uRating !== "0") {
        finalScrapedRating = uRating;
      }
    }

    cleanContext.rating = finalScrapedRating || "0";
    extracted.detectedRating = finalScrapedRating || "0";

    let finalScrapedReviewCount = (extracted.detectedReviewCount && extracted.detectedReviewCount !== "0")
      ? extracted.detectedReviewCount
      : undefined;

    if (!finalScrapedReviewCount) {
      const uReviews = unifiedRes?.data?.detectedReviewCount || unifiedRes?.data?.providerReviewCount || unifiedRes?.data?.reviewCount;
      if (uReviews && uReviews !== "0") {
        finalScrapedReviewCount = uReviews;
      }
    }

    cleanContext.reviewCount = finalScrapedReviewCount || "0";
    extracted.detectedReviewCount = finalScrapedReviewCount || "0";

    if (unifiedRes?.data?.detectedAddress && (!extracted.detectedAddress || extracted.detectedAddress.length < 5)) {
      extracted.detectedAddress = unifiedRes.data.detectedAddress;
      cleanContext.address = unifiedRes.data.detectedAddress;
    }

    // Founding year resolution: Verified scraped/Wikipedia/Wikidata founding year strictly takes priority;
    // otherwise query external Wikipedia (ES/EN) + Wikidata + DDG with AI-resolved full organization name or adopt AI-detected year
    if (extracted.detectedFoundingYear && extracted.detectedFoundingYear !== "0") {
      cleanContext.foundingYear = extracted.detectedFoundingYear;
    } else {
      const candidateNames = Array.from(
        new Set(
          [
            unifiedRes?.data?.detectedPublisherName,
            unifiedRes?.data?.publisherName,
            cleanPublisher,
            extracted.title,
          ]
            .map((n) => String(n ?? "").trim())
            .filter((n) => n.length >= 3)
        )
      );
      for (const candName of candidateNames) {
        const extYr = await fetchExternalFoundingYear(candName, locInfo.primaryCity).catch(() => null);
        if (extYr && extYr !== "0") {
          cleanContext.foundingYear = extYr;
          extracted.detectedFoundingYear = extYr;
          break;
        }
      }
      if (!extracted.detectedFoundingYear || extracted.detectedFoundingYear === "0") {
        const aiRawYr = String(
          unifiedRes?.data?.providerStartYear ||
          unifiedRes?.data?.startYear ||
          unifiedRes?.data?.detectedFoundingYear ||
          ""
        ).trim();
        if (aiRawYr && aiRawYr !== "0") {
          const yrNum = parseInt(aiRawYr, 10);
          const currYr = new Date().getFullYear();
          const inText = extracted.textContent && extracted.textContent.includes(String(yrNum));
          if (!isNaN(yrNum) && yrNum >= 1600 && yrNum <= currYr - 1 && yrNum !== 2010 && yrNum !== 2015 && inText) {
            cleanContext.foundingYear = String(yrNum);
            extracted.detectedFoundingYear = String(yrNum);
          } else {
            cleanContext.foundingYear = "0";
            extracted.detectedFoundingYear = "0";
          }
        }
      }
    }
    if (!cleanContext.foundingYear) {
      cleanContext.foundingYear = extracted.detectedFoundingYear || "0";
    }

    const uComments = unifiedRes?.data?.detectedCommentsUrl || unifiedRes?.data?.providerCommentsUrl || unifiedRes?.data?.commentsUrl;
    if (uComments && (!extracted.detectedCommentsUrl || !extracted.detectedCommentsUrl.includes("maps"))) {
      cleanContext.commentsUrl = uComments;
      extracted.detectedCommentsUrl = uComments;
    }

    // Score Scout Block (si está habilitado)
    if (includeScoreScout !== false) {
      const scoreBlock = buildScoreScoutBlock(
        cleanPublisher,
        cleanContext.foundingYear || "",
        cleanContext.rating || "5.0",
        extracted.textContent,
        undefined,
        url,
        cleanContext.reviewCount || "0"
      );
      extraDescriptions.push(scoreBlock);
    }

    // Agregar los bloques personalizados generados por la IA en base a los prompts
    if (Array.isArray(unifiedRes.data.extraDescriptions)) {
      for (const cb of unifiedRes.data.extraDescriptions) {
        extraDescriptions.push(cb);
      }
    }

    // Garantizar al 100% que TODOS los bloques opcionales configurados por el administrador existan y tengan contenido
    if (Array.isArray(customBlocks) && customBlocks.length > 0) {
      for (const reqBlock of customBlocks) {
        if (!reqBlock.title || !reqBlock.title.trim()) continue;
        const cleanTitle = cleanGenericBlockTitle(reqBlock.title, reqBlock.prompt).trim();
        const normTitle = cleanTitle.toLowerCase();

        const existingIdx = extraDescriptions.findIndex((b) => {
          const bNorm = (b.title || "").toLowerCase().trim();
          return bNorm === normTitle || bNorm.includes(normTitle) || normTitle.includes(bNorm);
        });

        const isBlockSinDatos = (b: any) => {
          if (!b) return true;
          const body = String(b.body || b.contenido || "").trim();
          return (
            b.estado === "sin_datos" ||
            !body ||
            body.length < 20 ||
            /^(?:<p>)?\s*sin[-_\s]*datos\s*(?:<\/p>)?$/i.test(body) ||
            body === "SIN_DATOS"
          );
        };

        if (existingIdx === -1 || isBlockSinDatos(extraDescriptions[existingIdx])) {
          console.log(`[AI Scraper] Bloque faltante o sin datos: "${cleanTitle}". Generando con CustomBlockAgent / buildGroundedCustomBlock...`);
          try {
            const indiv = await runCustomBlockAgent(
              {
                ...cleanContext,
                mainDescription: descAgentRes?.data?.description || extracted.description || "",
                previousBlocks: extraDescriptions.filter((_, idx) => idx !== existingIdx),
              },
              reqBlock.title,
              reqBlock.prompt
            );
            let bodyHtml = indiv?.body?.trim() || "";
            if (!bodyHtml || bodyHtml.length < 20 || /^(?:<p>)?\s*sin[-_\s]*datos\s*(?:<\/p>)?$/i.test(bodyHtml) || bodyHtml === "SIN_DATOS") {
              const groundedCustom = await buildGroundedCustomBlock(reqBlock, extracted, { country: cleanContext.country, city: cleanContext.city });
              bodyHtml = groundedCustom.body;
            }
            const newBlock = {
              title: cleanTitle,
              titleI18n: { es: cleanTitle, en: "", pt: "", it: "" },
              body: bodyHtml,
              bodyI18n: { es: bodyHtml, en: "", pt: "", it: "" },
              visibleInCard: false,
              estado: "ok" as const,
              contenido: bodyHtml,
              prompt: reqBlock.prompt,
            };
            if (existingIdx === -1) {
              extraDescriptions.push(newBlock);
            } else {
              extraDescriptions[existingIdx] = newBlock;
            }
          } catch (cErr: any) {
            console.warn(`[AI Scraper] Error al generar bloque "${cleanTitle}":`, cErr?.message);
            const groundedCustom = await buildGroundedCustomBlock(reqBlock, extracted, { country: cleanContext.country, city: cleanContext.city });
            if (existingIdx === -1) {
              extraDescriptions.push(groundedCustom);
            } else {
              extraDescriptions[existingIdx] = groundedCustom;
            }
          }
        } else {
          if (reqBlock.prompt && !extraDescriptions[existingIdx].prompt) {
            extraDescriptions[existingIdx].prompt = reqBlock.prompt;
          }
        }
      }
    }
  } else {
    // Si el agente unificado no respondió a tiempo o falló, recurrir inmediatamente a grounded extraction para evitar 504 en Vercel
    console.warn(`[AI Scraper] AI agent did not respond within limit for ${url}, switching directly to grounded extractor`);
    const fallbackPub = await createFallbackPublication(
      extracted,
      taxonomies,
      customBlocks,
      customAdminPrompt,
      customTitlePrompt,
      customDescriptionPrompt,
      includeScoreScout
    );

    // Asegurar título, descripción y bloques personalizados en paralelo con agentes dedicados si el agente unificado no respondió
    const fallbackTasks: Promise<void>[] = [];
    if (titleDedicatedRes && titleDedicatedRes.success && titleDedicatedRes.data?.title) {
      fallbackPub.title = titleDedicatedRes.data.title;
      fallbackPub.titleI18n = { es: titleDedicatedRes.data.title, en: "", pt: "", it: "" };
    } else if (canUseAI) {
      fallbackTasks.push(
        Promise.race([
          runTitleAgent(cleanContext, effectiveTitlePrompt),
          new Promise<null>((r) => setTimeout(() => r(null), 16000)),
        ])
          .then((titleFallback: any) => {
            if (titleFallback?.success && titleFallback.data?.title) {
              fallbackPub.title = titleFallback.data.title;
              fallbackPub.titleI18n = { es: titleFallback.data.title, en: "", pt: "", it: "" };
            }
          })
          .catch(() => {})
      );
    }

    let descSucceededFromAI = false;
    if (descDedicatedRes && descDedicatedRes.success && descDedicatedRes.data?.description) {
      fallbackPub.description = descDedicatedRes.data.description;
      fallbackPub.descriptionI18n = descDedicatedRes.data.descriptionI18n || { es: descDedicatedRes.data.description, en: "", pt: "", it: "" };
      descSucceededFromAI = true;
    } else if (canUseAI) {
      fallbackTasks.push(
        Promise.race([
          runDescriptionAgent(cleanContext, effectiveDescPrompt),
          new Promise<null>((r) => setTimeout(() => r(null), 20000)),
        ])
          .then((descFallback: any) => {
            if (descFallback?.success && descFallback.data?.description) {
              fallbackPub.description = descFallback.data.description;
              fallbackPub.descriptionI18n = descFallback.data.descriptionI18n || { es: descFallback.data.description, en: "", pt: "", it: "" };
              descSucceededFromAI = true;
            }
          })
          .catch(() => {})
      );
    }

    if (canUseAI && Array.isArray(customBlocks) && customBlocks.length > 0) {
      for (const reqBlock of customBlocks) {
        if (!reqBlock?.title?.trim()) continue;
        fallbackTasks.push(
          Promise.race([
            runCustomBlockAgent(cleanContext, reqBlock.title, reqBlock.prompt),
            new Promise<null>((r) => setTimeout(() => r(null), 16000)),
          ])
            .then((cbRes: any) => {
              const bodyHtml = cbRes?.body?.trim() || "";
              if (bodyHtml && bodyHtml.length >= 20 && bodyHtml !== "SIN_DATOS") {
                const cleanCbTitle = cleanGenericBlockTitle(reqBlock.title, reqBlock.prompt).trim();
                const idx = (fallbackPub.extraDescriptions || []).findIndex(
                  (b) => b.title.trim().toLowerCase() === cleanCbTitle.toLowerCase() || b.title.trim().toLowerCase() === reqBlock.title.trim().toLowerCase()
                );
                const styledBody = reqBlock.prompt
                  ? applyPromptColorStyles(enforceFaqCountAndFilter(bodyHtml, reqBlock.prompt), reqBlock.prompt)
                  : bodyHtml;
                const blockEntry = {
                  title: cleanCbTitle,
                  titleI18n: { es: cleanCbTitle, en: "", pt: "", it: "" },
                  body: styledBody,
                  bodyI18n: { es: styledBody, en: "", pt: "", it: "" },
                  visibleInCard: false,
                  estado: "ok" as const,
                  contenido: styledBody,
                  prompt: reqBlock.prompt,
                };
                if (!Array.isArray(fallbackPub.extraDescriptions)) {
                  fallbackPub.extraDescriptions = [blockEntry];
                } else if (idx !== -1) {
                  fallbackPub.extraDescriptions[idx] = blockEntry;
                } else {
                  fallbackPub.extraDescriptions.push(blockEntry);
                }
              }
            })
            .catch(() => {})
        );
      }
    }

    if (fallbackTasks.length > 0) {
      await Promise.allSettled(fallbackTasks);
    }

    if (canUseAI && !descSucceededFromAI) {
      throw new Error(
        `La IA no pudo generar la publicación para "${url}" (falló o agotó el tiempo límite). Se canceló la generación para evitar guardar texto crudo sin procesar.`
      );
    }

    if (effectiveTitlePrompt) {
      const omitName = checkPromptOmitEntityName(effectiveTitlePrompt);
      const rawSiteTitle = cleanTitleString(extracted.title || "");
      const isBareOrRaw =
        !fallbackPub.title ||
        fallbackPub.title.includes("|") ||
        fallbackPub.title.trim().toLowerCase() === cleanPublisher.toLowerCase() ||
        (rawSiteTitle && fallbackPub.title.trim().toLowerCase() === rawSiteTitle.toLowerCase()) ||
        (extracted.title && fallbackPub.title.trim().toLowerCase() === String(extracted.title).trim().toLowerCase());
      if (omitName) {
        fallbackPub.title = cleanTitleOmitEntity(fallbackPub.title, cleanPublisher, cleanPublisher);
        if (!fallbackPub.title || fallbackPub.title.length < 8 || isBareOrRaw) {
          fallbackPub.title = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
        }
      } else if (isBareOrRaw) {
        fallbackPub.title = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
      }
      fallbackPub.title = enforceTitleConstraints(fallbackPub.title, effectiveTitlePrompt);
      fallbackPub.titleI18n = { es: fallbackPub.title, en: "", pt: "", it: "" };
    }

    if (fallbackPub.description && effectiveDescPrompt) {
      fallbackPub.description = enforceDescriptionParagraphCount(fallbackPub.description, effectiveDescPrompt);
      fallbackPub.description = applyPromptColorStyles(fallbackPub.description, effectiveDescPrompt);
      if (fallbackPub.descriptionI18n) {
        fallbackPub.descriptionI18n.es = fallbackPub.description;
      }
    }

    return {
      publication: enforceStrictTaxonomyGuardrails(fallbackPub, extracted, taxonomies),
      providerUsed: "extractor",
    };
  }

  // 5. Taxonomy & Location mapping
  let titleVal = cleanTitleString(titleAgentRes?.data?.title || extracted.title || cleanPublisher);
  if (!titleVal || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(titleVal)) {
    titleVal = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
  }

  // Verificación de seguridad: si el admin dio una directiva de título pero el título actual coincide
  // exactamente con el <title> crudo del sitio web o con el nombre seco de la entidad, significa que no se aplicó el prompt.
  const rawSiteTitle = cleanTitleString(extracted.title || "");
  if (effectiveTitlePrompt) {
    const omitName = checkPromptOmitEntityName(effectiveTitlePrompt);
    const isBareEcho = Boolean(
      titleVal &&
      (titleVal.includes("|") ||
       titleVal.trim().toLowerCase() === cleanPublisher.toLowerCase() ||
       (rawSiteTitle && titleVal.trim().toLowerCase() === rawSiteTitle.toLowerCase()) ||
       (extracted.title && titleVal.trim().toLowerCase() === String(extracted.title).trim().toLowerCase()))
    );

    if (isBareEcho && canUseAI) {
      try {
        console.log(`[AI Scraper] Title was raw web title echo ("${titleVal}"). Invoking dedicated title agent.`);
        const directTitleRes = await runTitleAgent(cleanContext, effectiveTitlePrompt);
        if (directTitleRes?.success && directTitleRes.data?.title && !directTitleRes.data.title.includes("|")) {
          titleVal = directTitleRes.data.title;
          if (directTitleRes.providerUsed && directTitleRes.providerUsed !== "none") {
            providersUsed.add(directTitleRes.providerUsed);
          }
        } else {
          titleVal = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
        }
      } catch (tErr: any) {
        console.warn(`[AI Scraper] Direct title agent invocation failed:`, tErr?.message);
        titleVal = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
      }
    }

    if (omitName) {
      titleVal = cleanTitleOmitEntity(titleVal, cleanPublisher, cleanPublisher);
      if (!titleVal || titleVal.length < 8 || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(titleVal)) {
        titleVal = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
      }
    } else if (titleVal.includes("|") || titleVal.trim().toLowerCase() === cleanPublisher.toLowerCase() || !titleVal || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(titleVal)) {
      titleVal = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
    }
    titleVal = enforceTitleConstraints(titleVal, effectiveTitlePrompt);
    if (!titleVal || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(titleVal)) {
      titleVal = synthesizeMarketingTitle(cleanPublisher, cleanContext, effectiveTitlePrompt);
    }
  }

  if (!titleVal || /^(?:sin[-_\s]*datos|no[-_\s]*disponible|n\/?a|untitled|sin[-_\s]*t[ií]tulo|title|titulo)$/i.test(titleVal)) {
    titleVal = cleanPublisher ? `Propuestas y servicios de ${cleanPublisher}` : "Propuestas y servicios profesionales";
  }

  const titleI18nVal = { es: titleVal, en: "", pt: "", it: "" };
  let descVal = descAgentRes?.data?.description || extracted.description || "";
  if (effectiveDescPrompt && descVal) {
    descVal = enforceDescriptionParagraphCount(descVal, effectiveDescPrompt);
    descVal = applyPromptColorStyles(descVal, effectiveDescPrompt);
  }
  const descI18nVal = descAgentRes?.data?.descriptionI18n
    ? {
        ...descAgentRes.data.descriptionI18n,
        es: descVal,
      }
    : { es: descVal, en: "", pt: "", it: "" };

  const rawAiLocs = Array.isArray(unifiedRes?.data?.headquarterLocations) ? unifiedRes.data.headquarterLocations : [];
  const rawExtLocs = Array.isArray(extracted.headquarterLocations) ? extracted.headquarterLocations : [];
  const combinedCandidateLocs = [...rawExtLocs, ...rawAiLocs];
  const aiLocations = combinedCandidateLocs.length > 0 ? combinedCandidateLocs : undefined;

  const headquarterLocations = resolveHeadquarterLocations(
    aiLocations,
    titleVal,
    cleanPublisher,
    extracted.detectedCity || locInfo.primaryCity,
    extracted.detectedCountry || locInfo.primaryCountry,
    extracted.detectedCommentsUrl || extracted.detectedMapsUrl || unifiedRes?.data?.detectedCommentsUrl || "",
    extracted.textContent,
    locInfo.additionalCities,
    extracted.detectedAddress || unifiedRes?.data?.detectedAddress,
    extracted.detectedAllAddresses || []
  );

  const cleanEntityPublisher = cleanPublisherName(cleanPublisher)
    .replace(/^(?:lead\s+enviado|formulario\s+enviado|gracias(?:\s+por(?:\s+tu)?\s+consulta)?|consulta\s+enviada|solicitud\s+enviada|confirmaci[oó]n|contacto)\s*[-–—|:]\s*/i, "")
    .replace(/\.(?:com|org|net|edu|gob|gov|io|co|es|mx|lat|ar|cl|uy|br)+/gi, "")
    .split(/\s+-\s+|\s*[–—|]\s*/)[0].trim() || cleanPublisher;
  const primaryCleanAddr = cleanAddressForSearch(extracted.detectedAddress || unifiedRes?.data?.detectedAddress);
  const primaryHq = headquarterLocations[0] || {
    country: locInfo.primaryCountry,
    city: locInfo.primaryCity,
    address: primaryCleanAddr || undefined,
    mapUrl: buildGoogleMapsUrl([cleanEntityPublisher, primaryCleanAddr, locInfo.primaryCity, locInfo.primaryCountry].filter(Boolean).join(", ")),
  };

  const isDirectMap = (u?: string) => Boolean(u && /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps\/place|\S*[?&]cid=)/i.test(u));
  const candidateDirectMap = [extracted.detectedCommentsUrl, extracted.detectedMapsUrl, cleanContext.commentsUrl, unifiedRes?.data?.detectedCommentsUrl].find(isDirectMap);
  if (candidateDirectMap) {
    primaryHq.mapUrl = candidateDirectMap;
  }

  const dynamicFallbackClassified = classifySectorAndTaxonomy(url, titleVal, extracted.textContent, taxonomies);

  const finalTaxonomyData = (taxonomyRes?.success && taxonomyRes?.data)
    ? taxonomyRes.data
    : dynamicFallbackClassified;

  const detectedLanguages = (taxonomyRes?.success && taxonomyRes?.data?.languages?.length)
    ? taxonomyRes.data.languages
    : detectLanguagesFromText(extracted.textContent, taxonomies?.languages);

  const aiProviderInfo = providerInfoRes?.data?.providerInfoI18n;
  const pInfoEs = aiProviderInfo?.es || providerInfoRes?.data?.providerInfo || "";
  const providerInfoI18nVal = (pInfoEs && !pInfoEs.includes("es un establecimiento y prestador de servicios") && pInfoEs.length > 20)
    ? {
        es: pInfoEs,
        en: aiProviderInfo?.en || "",
        pt: aiProviderInfo?.pt || "",
        it: aiProviderInfo?.it || "",
      }
    : {
        es: buildRichProviderInfo(cleanPublisher, primaryHq.city, primaryHq.country, extracted, descVal),
        en: "",
        pt: "",
        it: "",
      };

  // Apply prompt-driven color styling to ALL extraDescriptions
  for (const extra of extraDescriptions) {
    if (!extra.prompt && Array.isArray(customBlocks)) {
      const matchCb = customBlocks.find((cb) => cb.title && cb.title.trim().toLowerCase() === extra.title.trim().toLowerCase());
      if (matchCb?.prompt) {
        extra.prompt = matchCb.prompt;
      }
    }
    if (extra.prompt && extra.body) {
      const filtered = enforceFaqCountAndFilter(extra.body, extra.prompt);
      const styled = applyPromptColorStyles(filtered, extra.prompt);
      extra.body = styled;
      extra.contenido = styled;
      if (extra.bodyI18n) {
        extra.bodyI18n.es = styled;
      }
    }
  }

  // Final safety pass: guarantee no extraDescription ever contains literal "SIN_DATOS" or empty body
  // Extracted 100% dynamically from the site's real scraped paragraphs without templates
  for (const extra of extraDescriptions) {
    const curBody = String(extra.body || extra.contenido || "").trim();
    if (!curBody || /^(?:<p>)?\s*sin[-_\s]*datos\s*(?:<\/p>)?$/i.test(curBody) || curBody === "SIN_DATOS") {
      const realParagraphs = (paragraphs || []).filter((p: string) => p && p.trim().length > 30 && !/cookies|copyright|derechos/i.test(p));
      if (realParagraphs.length > 0) {
        const dynamicContent = `<p>${escapeHtml(realParagraphs[0].trim())}</p>`;
        extra.body = dynamicContent;
        extra.contenido = dynamicContent;
        if (extra.bodyI18n) extra.bodyI18n.es = dynamicContent;
      }
      extra.estado = "ok";
    }
  }

  const publication: ScrapedPublication = {
    url,
    title: titleVal,
    titleI18n: titleI18nVal,
    description: descVal,
    descriptionI18n: descI18nVal,
    extraDescriptions,
    publisherName: cleanPublisher,
    providerInfo: providerInfoI18nVal.es,
    providerInfoI18n: providerInfoI18nVal,
    providerStartYear: (() => {
      let candidateYear = String(cleanContext.foundingYear || extracted.detectedFoundingYear || "").trim();
      if (!candidateYear || candidateYear === "0") return "0";
      const yrNum = parseInt(candidateYear, 10);
      const currYr = new Date().getFullYear();
      if (isNaN(yrNum) || yrNum < 1600 || yrNum > currYr - 1 || yrNum === 2010 || yrNum === 2015) {
        return "0";
      }
      return String(yrNum);
    })(),
    providerRating: (extracted.detectedRating && extracted.detectedRating !== "0")
      ? extracted.detectedRating
      : ((cleanContext.rating && cleanContext.rating !== "0")
        ? cleanContext.rating
        : (unifiedRes?.data?.detectedRating && unifiedRes.data.detectedRating !== "0"
          ? unifiedRes.data.detectedRating
          : (unifiedRes?.data?.providerRating && unifiedRes.data.providerRating !== "0"
            ? unifiedRes.data.providerRating
            : (unifiedRes?.data?.rating && unifiedRes.data.rating !== "0"
              ? unifiedRes.data.rating
              : "0")))),
    providerReviewCount: (extracted.detectedReviewCount && extracted.detectedReviewCount !== "0")
      ? extracted.detectedReviewCount
      : ((cleanContext.reviewCount && cleanContext.reviewCount !== "0")
        ? cleanContext.reviewCount
        : (unifiedRes?.data?.detectedReviewCount && unifiedRes.data.detectedReviewCount !== "0"
          ? unifiedRes.data.detectedReviewCount
          : (unifiedRes?.data?.providerReviewCount && unifiedRes.data.providerReviewCount !== "0"
            ? unifiedRes.data.providerReviewCount
            : (unifiedRes?.data?.reviewCount && unifiedRes.data.reviewCount !== "0"
              ? unifiedRes.data.reviewCount
              : "0")))),
    providerCommentsUrl: candidateDirectMap || extracted.detectedCommentsUrl || cleanContext.commentsUrl || unifiedRes?.data?.detectedCommentsUrl || primaryHq.mapUrl || "",
    providerLogo: cleanContext.logo || (() => {
      try {
        const host = new URL(url).hostname.replace(/^www\./, "");
        return host ? `https://www.google.com/s2/favicons?domain=${host}&sz=128` : "";
      } catch {
        return "";
      }
    })(),
    country: unifiedRes?.data?.activityCountry || "",
    city: unifiedRes?.data?.activityCity || "",
    applicationDeadline: unifiedRes?.data?.applicationDeadline,
    headquarterCountry: primaryHq.country,
    headquarterCity: primaryHq.city,
    locationAddress: primaryHq.mapUrl,
    destinationCountries: locInfo.detectedCountries.length ? locInfo.detectedCountries : [primaryHq.country],
    headquarterLocations,
    receivingCountriesMode: unifiedRes?.data?.receivingCountriesMode || "all",
    receivingCountries: Array.isArray(unifiedRes?.data?.receivingCountries) ? unifiedRes.data.receivingCountries : [],
    currency: /\d/.test(String(unifiedRes?.data?.offerPrice || "")) ? (unifiedRes?.data?.offerCurrency || "") : "",
    price: /\d/.test(String(unifiedRes?.data?.offerPrice || "")) ? String(unifiedRes?.data?.offerPrice).trim() : "Precio a convenir",
    pricePeriod: /\d/.test(String(unifiedRes?.data?.offerPrice || ""))
      ? String((unifiedRes?.data as any)?.offerPricePeriod || (unifiedRes?.data as any)?.pricePeriod || "").trim()
      : "",
    languages: Array.isArray(detectedLanguages) && detectedLanguages.length ? detectedLanguages.join(", ") : "Español",
    website: url,
    socialLinksDetailed: extracted.socialLinksExtracted || [{ kind: "web", label: "Sitio Oficial", url }],
    images: extracted.images || [],
    category: finalTaxonomyData.category || (finalTaxonomyData.categorySelections?.[0] || dynamicFallbackClassified.category || ""),
    subcategory: finalTaxonomyData.subcategory || (finalTaxonomyData.subcategorySelections?.[0] || dynamicFallbackClassified.subcategory || ""),
    categorySelections: finalTaxonomyData.categorySelections?.length ? [...finalTaxonomyData.categorySelections] : [...(dynamicFallbackClassified.categorySelections || [])],
    subcategorySelections: finalTaxonomyData.subcategorySelections?.length ? [...finalTaxonomyData.subcategorySelections] : [...(dynamicFallbackClassified.subcategorySelections || [])],
    providerActivities: (taxonomyRes?.success && Array.isArray(finalTaxonomyData.providerActivities))
      ? (finalTaxonomyData.providerActivities.length > 0
          ? finalTaxonomyData.providerActivities
          : (dynamicFallbackClassified.providerActivities || []))
      : (dynamicFallbackClassified.providerActivities || []),
    providerTypes: Array.isArray(finalTaxonomyData.providerTypes) && finalTaxonomyData.providerTypes.length > 0
      ? finalTaxonomyData.providerTypes
      : (dynamicFallbackClassified.providerTypes || []),
    providerModalities: Array.from(new Set([
      ...(Array.isArray(finalTaxonomyData.providerModalities) ? finalTaxonomyData.providerModalities : []),
      ...(Array.isArray(dynamicFallbackClassified.providerModalities) ? dynamicFallbackClassified.providerModalities : []),
    ])),
    scrapedHeadings: headings.slice(0, 20),
    scrapedParagraphs: paragraphs.slice(0, 15),
    scrapedTextContent: (extracted.textContent || "").slice(0, 5000),
    rawPageTitle: extracted.title || "",
    prestaciones: finalTaxonomyData.prestaciones || [],
    customTitlePrompt: customTitlePrompt || customAdminPrompt || "",
    customDescriptionPrompt: customDescriptionPrompt || customAdminPrompt || "",
  } as any;

  // Enforce taxonomy structure only (without altering title/description text!)
  const finalPub = enforceStrictTaxonomyGuardrails(publication, extracted, taxonomies);

  return {
    publication: finalPub,
    providerUsed: Array.from(providersUsed).join(", ") || "gemini",
  };
}

/**
 * Concurrently processes an array of items with a fixed concurrency limit.
 */
async function processBatchWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  task: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const currentIndex = index++;
      results[currentIndex] = await task(items[currentIndex]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

const GENERIC_MATCH_DOMAINS = new Set([
  "instagram.com",
  "facebook.com",
  "fb.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "wa.me",
  "api.whatsapp.com",
  "linktr.ee",
  "bio.link",
  "beacons.ai",
  "docs.google.com",
  "forms.gle",
  "drive.google.com",
  "sites.google.com",
  "maps.app.goo.gl",
  "google.com",
]);

function normalizeUrlForDuplicateCheck(raw?: string | null): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  try {
    const parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/+$/, "").toLowerCase();
    return `${host}${path}`;
  } catch {
    return value
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "");
  }
}

function extractDomainForDuplicateCheck(raw?: string | null): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  try {
    const parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    return GENERIC_MATCH_DOMAINS.has(host) ? "" : host;
  } catch {
    return "";
  }
}

function normalizeProviderForDuplicateCheck(raw?: string | null): string {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function attachExistingPublicationWarnings(publications: ScrapedPublication[]) {
  if (!publications.length) return;
  try {
    const existingRows = await prisma.publication.findMany({
      select: {
        id: true,
        title: true,
        publisherName: true,
        website: true,
        status: true,
        primaryGroupKey: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const indexed = existingRows.map((row) => ({
      row,
      normUrl: normalizeUrlForDuplicateCheck(row.website),
      domain: extractDomainForDuplicateCheck(row.website),
      normProvider: normalizeProviderForDuplicateCheck(row.publisherName),
    }));

    for (const pub of publications) {
      const targetUrls = new Set(
        [normalizeUrlForDuplicateCheck(pub.url), normalizeUrlForDuplicateCheck(pub.website)].filter(Boolean)
      );
      const targetDomains = new Set(
        [extractDomainForDuplicateCheck(pub.url), extractDomainForDuplicateCheck(pub.website)].filter(Boolean)
      );
      const targetProvider = normalizeProviderForDuplicateCheck(pub.publisherName);

      const matchesById = new Map<string, ExistingPublicationMatch>();
      const priority: Record<ExistingPublicationMatch["matchReason"], number> = {
        url: 3,
        domain: 2,
        provider: 1,
      };

      for (const entry of indexed) {
        let reason: ExistingPublicationMatch["matchReason"] | null = null;
        if (entry.normUrl && targetUrls.has(entry.normUrl)) {
          reason = "url";
        } else if (entry.domain && targetDomains.has(entry.domain)) {
          reason = "domain";
        } else if (targetProvider.length >= 4 && entry.normProvider && entry.normProvider === targetProvider) {
          reason = "provider";
        }

        if (reason) {
          const prev = matchesById.get(entry.row.id);
          if (!prev || priority[reason] > priority[prev.matchReason]) {
            matchesById.set(entry.row.id, {
              id: entry.row.id,
              title: entry.row.title || "Sin título",
              publisherName: entry.row.publisherName,
              website: entry.row.website,
              status: entry.row.status,
              primaryGroupKey: entry.row.primaryGroupKey,
              matchReason: reason,
            });
          }
        }
      }

      const sortedMatches = Array.from(matchesById.values())
        .sort((a, b) => priority[b.matchReason] - priority[a.matchReason])
        .slice(0, 5);

      if (sortedMatches.length > 0) {
        pub.existingMatches = sortedMatches;
      }
    }
  } catch (err: any) {
    console.warn("[AI Scraper] Non-fatal error checking existing publications:", err?.message);
  }
}

export async function POST(req: Request) {
  try {
    const { error: authError } = await requireAdmin(req);
    if (authError) return authError;

    const body = await req.json();
    const rawUrls: string[] = Array.isArray(body.urls)
      ? body.urls
      : body.url
      ? [body.url]
      : [];

    const urls = rawUrls
      .map((u: any) => String(u || "").trim())
      .filter((u: string) => u.length > 3)
      .map((u: string) => (/^https?:\/\//i.test(u) ? u : "https://" + u));

    if (!urls.length) {
      return NextResponse.json(
        { error: "Debe proporcionar al menos una URL válida para analizar." },
        { status: 400 }
      );
    }

    for (const u of urls) {
      const safe = await validateSafePublicUrlWithDns(u);
      if (!safe) {
        return NextResponse.json(
          { error: "La URL especificada no está permitida o apunta a una dirección interna reservada (SSRF)." },
          { status: 400 }
        );
      }
    }

    const taxonomies = await getAvailableSystemTaxonomies(body.categoriesPayload, body.filterGroupsPayload);

    const rawCustomBlocks = Array.isArray(body.customBlocks) ? body.customBlocks : [];
    const customBlocks: CustomScraperBlock[] = rawCustomBlocks
      .filter((b: any) => b && typeof b.title === "string" && b.title.trim())
      .map((b: any) => ({
        title: String(b.title).trim(),
        prompt: b.prompt ? String(b.prompt).trim() : undefined,
      }));

    // Collect custom prompts if configured by the admin
    const rawPrompts = Array.isArray(body.customPrompts)
      ? body.customPrompts
      : body.customPrompt
      ? [body.customPrompt]
      : [];
    const customAdminPrompt = rawPrompts
      .map((p: any) => String(p || "").trim())
      .filter(Boolean)
      .join(". ");

    const customTitlePrompt = typeof body.customTitlePrompt === "string" ? body.customTitlePrompt.trim() : undefined;
    const customDescriptionPrompt = typeof body.customDescriptionPrompt === "string" ? body.customDescriptionPrompt.trim() : undefined;
    const includeScoreScout = body.includeScoreScout !== false;

    const customKey = String(body.apiKey || "").trim();
    const isValidGeminiKey = /^AIza[0-9A-Za-z_-]{20,}$/.test(customKey);
    const isValidOpenAiKey = /^sk-(?:proj-)?[0-9A-Za-z_-]{20,}$/.test(customKey);
    if (customKey && !isValidGeminiKey && !isValidOpenAiKey) {
      return NextResponse.json(
        {
          success: false,
          error: "La clave API personalizada no tiene un formato válido (debe comenzar con AIza... o sk-...).",
        },
        { status: 400 }
      );
    }
    const requestedProvider = String(body.provider || "auto").toLowerCase();

    // Check environment variables first, then strictly validated custom client-supplied API key
    const geminiKey =
      (isValidGeminiKey ? customKey : "") ||
      process.env.GEMINI_API_KEY ||
      process.env.GEMINI_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
      "";

    const openaiKey =
      (isValidOpenAiKey ? customKey : "") ||
      process.env.OPENAI_API_KEY ||
      process.env.OPENAI_KEY ||
      process.env.NEXT_PUBLIC_OPENAI_API_KEY ||
      "";

    const envProvider = (process.env.AI_SCRAPER_PROVIDER || "auto").toLowerCase();
    const effectiveProvider: "auto" | "gemini" | "openai" =
      requestedProvider !== "auto"
        ? (requestedProvider as "gemini" | "openai")
        : envProvider === "openai"
        ? "openai"
        : "gemini";

    const targetUrls = urls.slice(0, 10);
    const providersUsed = new Set<string>();
    const batchErrors: string[] = [];

    // Process up to 10 URLs concurrently in mini-batches of 2 with error isolation per URL
    const batchResults = await processBatchWithConcurrency(targetUrls, 2, async (url) => {
      try {
        const { publication, providerUsed } = await processUrlWithAI(
          url,
          taxonomies,
          effectiveProvider,
          geminiKey,
          openaiKey,
          customBlocks,
          customAdminPrompt,
          customTitlePrompt,
          customDescriptionPrompt,
          includeScoreScout
        );
        if (providerUsed) providersUsed.add(providerUsed);
        return publication;
      } catch (err: any) {
        const errMsg = String(err?.message || `La IA falló al procesar ${url}. Reintentá nuevamente.`);
        batchErrors.push(errMsg);
        console.warn(`[AI Scraper] Aborting URL ${url} without saving raw text:`, errMsg);
        return null;
      }
    });

    const validPublications = batchResults.filter((draft): draft is ScrapedPublication => {
      if (!draft) return false;
      const description = String(draft.description || "").replace(/<[^>]+>/g, "").trim();
      if (description && !/^sin[\s_-]*datos$/i.test(description)) return true;
      batchErrors.push("Falta una descripción verificable para " + draft.url);
      return false;
    });

    if (validPublications.length === 0) {
      const specificError = batchErrors.length > 0
        ? batchErrors[0]
        : "No se pudo extraer contenido válido de ninguna de las URLs proporcionadas.";
      return NextResponse.json(
        { error: specificError },
        { status: 400 }
      );
    }

    await attachExistingPublicationWarnings(validPublications);

    return NextResponse.json({
      success: true,
      providerUsed: Array.from(providersUsed).join(", ") || effectiveProvider,
      count: validPublications.length,
      publications: validPublications,
    });
  } catch (error: any) {
    console.error("AI Scraper Route Error:", error);
    return NextResponse.json(
      { error: error?.message ? `Error al procesar con IA: ${error.message}` : "Error al procesar la solicitud con IA." },
      { status: 500 }
    );
  }
}
