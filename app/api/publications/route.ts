import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { convertAmount, type CurrencyCode } from "@/app/lib/currency";

function toInt(v: string | null, def: number) {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(1, Math.trunc(n)) : def;
}

function norm(input: any) {
  return String(input ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[,\-/_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string, max: number) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (!la || !lb) return Math.max(la, lb);
  if (lb > la) return levenshtein(b, a, max);

  let prev = new Array(lb + 1);
  let cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[lb];
}

function splitCsv(raw: string | null) {
  return raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
}

function splitCsvWithKnownValues(rawValue: string | null, knownValues: string[]) {
  const raw = String(rawValue ?? "").trim();
  if (!raw) return [];

  const knownByKey = new Map(knownValues.map((value) => [norm(value), value]));
  const exact = knownByKey.get(norm(raw));
  if (exact) return [exact];

  const chunks = raw.split(",").map((chunk) => chunk.trim()).filter(Boolean);
  if (chunks.length <= 1 || !knownValues.length) return chunks;

  const values: string[] = [];
  for (let index = 0; index < chunks.length;) {
    let matchedValue = "";
    let matchedEnd = index;

    for (let end = chunks.length - 1; end >= index; end -= 1) {
      const candidate = chunks.slice(index, end + 1).join(", ");
      const known = knownByKey.get(norm(candidate));
      if (known) {
        matchedValue = known;
        matchedEnd = end;
        break;
      }
    }

    if (matchedValue) {
      values.push(matchedValue);
      index = matchedEnd + 1;
    } else {
      values.push(chunks[index]);
      index += 1;
    }
  }

  return values.filter(Boolean);
}

function parseMultiField(value: any): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? "").trim()).filter(Boolean);
  const raw = String(value ?? "").trim();
  if (!raw) return [];
  if (raw.includes(",")) return raw.split(",").map((entry) => entry.trim()).filter(Boolean);
  return [raw];
}

function normalizeTaxonomyTypeKey(value: string) {
  const key = norm(value);
  if (["tipo", "tipos"].includes(key)) return "tipos";
  if (["prestacion", "prestaciones"].includes(key)) return "prestacion";
  if (["idioma", "idiomas"].includes(key)) return "idiomas";
  return key;
}

function parseMoney(value: string | null) {
  if (!value) return NaN;
  const digits = String(value).replace(/[^\d]/g, "");
  if (!digits) return NaN;
  return Number(digits);
}

const SUPPORTED_CURRENCIES = new Set<CurrencyCode>([
  "ARS",
  "USD",
  "EUR",
  "BRL",
  "CLP",
  "COP",
  "MXN",
  "PEN",
  "UYU",
  "JPY",
  "RUB",
]);

const HOME_HOW_TAG = "home-how-it-works";

function toCurrencyCode(value: string | null | undefined): CurrencyCode | null {
  const code = String(value ?? "").trim().toUpperCase() as CurrencyCode;
  return SUPPORTED_CURRENCIES.has(code) ? code : null;
}

const CONVERSATIONAL_STOPWORDS = new Set([
  "estoy", "estas", "esta", "estamos", "estan", "busco", "buscando", "buscar", "buscamos", "buscan",
  "necesito", "necesitamos", "necesita", "necesitan", "quiero", "queremos", "quisiera", "quisieramos",
  "me", "te", "se", "nos", "les", "le", "mi", "tu", "su", "mis", "tus", "sus", "mio", "mia", "tuyo",
  "gustaria", "gustaría", "interesa", "interesaria", "interesaría", "ando", "andamos",
  "esto", "esta", "este", "estos", "estas", "eso", "esa", "ese", "esos", "esas", "aquel", "aquello",
  "algo", "asi", "así", "tipo", "tal", "tales", "como", "cosa", "cosas", "tema", "temas",
  "lugar", "lugares", "sitio", "sitios", "para", "por", "sobre", "entre", "hacia", "desde", "hasta",
  "sin", "tras", "durante", "mediante", "segun", "según", "contra",
  "un", "una", "unos", "unas", "el", "la", "los", "las", "lo", "al", "del", "de", "en", "a", "con",
  "que", "qué", "quien", "quién", "quienes", "quiénes", "cual", "cuál", "cuales", "cuáles",
  "donde", "dónde", "cuando", "cuándo", "como", "cómo", "cuanto", "cuánto", "cuanta", "cuánta",
  "y", "e", "o", "u", "pero", "sino", "mas", "más", "ademas", "además", "tambien", "también",
  "si", "no", "ni", "ya", "muy", "mucho", "mucha", "muchos", "muchas", "poco", "poca",
  "viaje", "viajes", "viajar", "viajero", "viajeros", "viajera",
  "i", "you", "we", "they", "he", "she", "it", "my", "your", "our", "their",
  "am", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "looking", "search", "searching", "find", "finding", "need", "needs", "want", "wants",
  "would", "like", "for", "to", "in", "at", "by", "from", "with", "about",
  "a", "an", "the", "this", "that", "some", "any", "something", "somewhere",
  "estou", "procurando", "preciso", "quero", "sto", "cercando", "cerco", "bisogno"
]);

const CONCEPT_EXPANSIONS: Record<string, string[]> = {
  "escuela": ["educacion", "estudios", "colegio", "universidad", "instituto", "facultad", "carrera", "carreras", "academico", "formacion", "curso", "clases", "licenciatura", "grado", "posgrado", "master", "maestria", "intercambio"],
  "colegio": ["escuela", "instituto", "educacion", "universidad", "estudios"],
  "universidad": ["facultad", "carrera", "carreras", "posgrado", "maestria", "licenciatura", "educacion", "estudios", "universitaria", "universitario", "academico", "instituto", "escuela"],
  "facultad": ["universidad", "carrera", "licenciatura", "educacion", "posgrado"],
  "carrera": ["universidad", "carreras", "licenciatura", "estudios", "grado", "facultad"],
  "carreras": ["universidad", "carrera", "licenciatura", "estudios", "grado", "facultad"],
  "estudiar": ["educacion", "estudios", "universidad", "escuela", "curso", "carrera", "instituto", "academico"],
  "estudio": ["educacion", "estudios", "universidad", "escuela", "curso", "carrera"],
  "estudios": ["educacion", "estudio", "universidad", "escuela", "curso", "carrera", "universitario"],
  "educacion": ["escuela", "universidad", "estudios", "instituto", "colegio", "carrera", "formacion", "capacitacion"],

  "salud": ["medicina", "medico", "medica", "hospital", "clinica", "sanatorio", "obra social", "prepaga", "osep", "atencion", "asistencia", "doctor", "emergencia", "guardia", "consulta"],
  "medicina": ["salud", "medico", "medica", "hospital", "clinica", "sanatorio", "obra social", "atencion", "doctor"],
  "medico": ["medicina", "salud", "hospital", "clinica", "sanatorio", "obra social", "doctor", "atencion"],
  "medica": ["medicina", "salud", "hospital", "clinica", "sanatorio", "obra social", "doctor", "atencion"],
  "hospital": ["salud", "clinica", "sanatorio", "medicina", "medico", "atencion", "osep"],
  "clinica": ["hospital", "salud", "sanatorio", "medicina", "medico", "atencion"],
  "obra social": ["salud", "osep", "prepaga", "medicina", "cobertura", "afiliacion"],
  "osep": ["obra social", "salud", "medicina", "hospital", "atencion", "mendoza"],

  "abogado": ["legal", "juridico", "leyes", "tramite", "visa", "visas", "ciudadania", "migratorio", "migraciones", "pasaporte", "radicacion", "residencia", "estudio juridico"],
  "abogados": ["legal", "juridico", "leyes", "tramite", "visa", "visas", "ciudadania", "migratorio", "migraciones", "pasaporte", "radicacion", "residencia", "estudio juridico"],
  "legal": ["abogado", "juridico", "leyes", "tramite", "visa", "ciudadania", "migratorio"],
  "juridico": ["legal", "abogado", "leyes", "tramite", "estudio juridico"],
  "visa": ["visas", "tramite", "migratorio", "migraciones", "pasaporte", "ciudadania", "residencia", "consulado", "embajada", "abogado"],
  "visas": ["visa", "tramite", "migratorio", "migraciones", "pasaporte", "ciudadania", "residencia", "consulado", "embajada", "abogado"],
  "ciudadania": ["pasaporte", "tramite", "italiana", "espanola", "visa", "migratorio", "abogado", "nacionalidad", "residencia"],
  "pasaporte": ["ciudadania", "tramite", "visa", "migraciones", "nacionalidad"],
  "migraciones": ["migratorio", "visa", "radicacion", "residencia", "tramite", "abogado"],

  "alojamiento": ["hospedaje", "residencia", "habitacion", "departamento", "depto", "hotel", "hostel", "alquiler", "estudiantes", "vivienda"],
  "hospedaje": ["alojamiento", "hotel", "hostel", "residencia", "habitacion", "alquiler"],
  "departamento": ["alquiler", "depto", "alojamiento", "habitacion", "vivienda", "residencia"],
  "hotel": ["hospedaje", "alojamiento", "hostel", "residencia", "habitacion"],

  "trabajo": ["empleo", "pasantia", "voluntariado", "laboral", "puesto", "remunerado", "work"],
  "empleo": ["trabajo", "pasantia", "laboral", "voluntariado"],
  "voluntariado": ["voluntario", "pasantia", "ong", "social", "intercambio", "trabajo"],
  "pasantia": ["practica", "trabajo", "empleo", "formacion", "estudiantes", "internship"],

  "idioma": ["idiomas", "ingles", "italiano", "portugues", "aleman", "frances", "curso", "aprender", "profesor", "clases"],
  "idiomas": ["idioma", "ingles", "italiano", "portugues", "aleman", "frances", "curso", "aprender", "profesor", "clases"],
  "ingles": ["idioma", "idiomas", "english", "curso", "clases", "toefl", "ielts", "profesor"],
  "italiano": ["idioma", "idiomas", "curso", "clases", "ciudadania"],

  "ingenieria": ["carrera", "carreras", "universidad", "facultad", "educacion", "grado", "estudios", "licenciatura", "tecnologia", "sistemas"],
  "ingeniería": ["carrera", "carreras", "universidad", "facultad", "educacion", "grado", "estudios", "licenciatura", "tecnologia", "sistemas"],
  "abogacia": ["carrera", "carreras", "universidad", "facultad", "abogado", "derecho", "leyes", "educacion", "licenciatura"],
  "abogacía": ["carrera", "carreras", "universidad", "facultad", "abogado", "derecho", "leyes", "educacion", "licenciatura"],
  "psicologia": ["carrera", "carreras", "universidad", "facultad", "salud", "educacion", "licenciatura"],
  "psicología": ["carrera", "carreras", "universidad", "facultad", "salud", "educacion", "licenciatura"],
  "administracion": ["carrera", "carreras", "universidad", "facultad", "negocios", "empresa", "educacion", "licenciatura"],
  "administración": ["carrera", "carreras", "universidad", "facultad", "negocios", "empresa", "educacion", "licenciatura"],
  "marketing": ["carrera", "carreras", "universidad", "facultad", "negocios", "publicidad", "comunicacion", "educacion"],
  "diseno": ["carrera", "carreras", "universidad", "facultad", "grafico", "educacion"],
  "diseño": ["carrera", "carreras", "universidad", "facultad", "grafico", "educacion"],
  "seguro": ["salud", "obra social", "prepaga", "asistencia", "cobertura", "viaje", "medico"],
  "cobertura": ["salud", "obra social", "prepaga", "seguro", "medicina", "osep"],

  "mendoza": ["mendoza", "argentina", "osep"],
  "cordoba": ["cordoba", "argentina", "siglo 21", "universidad"],
  "buenos aires": ["buenos aires", "argentina", "kennedy", "uba"],
  "argentina": ["argentina", "buenos aires", "mendoza", "cordoba"],
  "italia": ["italia", "italiana", "roma", "milan"],
  "espana": ["espana", "espanola", "madrid", "barcelona"],
};

function calculateSmartSearchScore(p: any, queryRaw: string): number {
  const qClean = norm(queryRaw);
  if (!qClean) return 1;

  const rawTokens = qClean.split(/\s+/).filter(Boolean);
  if (!rawTokens.length) return 1;

  // Build target searchable fields
  const titleText = norm([p.title, ...i18nValues(p.titleI18n)].filter(Boolean).join(" "));
  const publisherText = norm(p.publisherName || "");
  const categoryText = norm([p.category, ...i18nValues(p.categoryI18n), p.subcategory, ...i18nValues(p.subcategoryI18n)].filter(Boolean).join(" "));
  const locationText = norm([
    p.country,
    p.city,
    ...((p.fields?.travelDestinations ?? []).flatMap((d: any) => [d?.country, d?.city])),
    ...((p.fields?.headquarterLocations ?? []).flatMap((d: any) => [d?.country, d?.city])),
  ].filter(Boolean).join(" "));
  const descText = norm([p.description, ...i18nValues(p.descriptionI18n)].filter(Boolean).join(" "));
  const tagsText = norm([
    ...(p.filterOptions?.map((fo: any) => fo.filterOption?.label ?? "") ?? []),
    ...(p.filterOptions?.flatMap((fo: any) => i18nValues(fo.filterOption?.labelI18n)) ?? []),
    ...(Array.isArray(p.fields?.categorySelections) ? p.fields.categorySelections : []),
    ...(Array.isArray(p.fields?.subcategorySelections) ? p.fields.subcategorySelections : []),
    ...(Array.isArray(p.fields?.extraDescriptions) ? p.fields.extraDescriptions.flatMap((e: any) => [e?.title, e?.body]) : []),
  ].filter(Boolean).join(" "));

  const fullHaystack = `${titleText} ${publisherText} ${categoryText} ${locationText} ${descText} ${tagsText}`;

  // 1. Exact full phrase match bonus
  let score = 0;
  if (fullHaystack.includes(qClean)) {
    score += 180;
    if (titleText.includes(qClean)) score += 150;
    if (publisherText.includes(qClean)) score += 120;
    if (categoryText.includes(qClean)) score += 80;
  }

  // 2. Extract meaningful keywords (strip conversational stopwords)
  let meaningfulTokens = rawTokens.filter((t) => t.length >= 2 && !CONVERSATIONAL_STOPWORDS.has(t));
  if (!meaningfulTokens.length) {
    meaningfulTokens = rawTokens.filter((t) => t.length >= 3);
  }
  if (!meaningfulTokens.length) {
    meaningfulTokens = rawTokens;
  }

  // 3. Match and score meaningful tokens
  let matchedMeaningfulCount = 0;

  for (const token of meaningfulTokens) {
    let tokenScore = 0;

    // Direct token matching in prioritized fields
    if (titleText.includes(token)) tokenScore += 50;
    if (publisherText.includes(token)) tokenScore += 45;
    if (categoryText.includes(token)) tokenScore += 40;
    if (locationText.includes(token)) tokenScore += 30;
    if (tagsText.includes(token)) tokenScore += 20;
    if (descText.includes(token)) tokenScore += 15;

    // Fuzzy matching for token if no exact hit in title/publisher
    if (tokenScore === 0 && token.length >= 3) {
      const maxDist = token.length <= 4 ? 1 : 2;
      const titleWords = titleText.split(/\s+/);
      for (const tw of titleWords) {
        if (Math.abs(tw.length - token.length) <= maxDist && levenshtein(tw, token, maxDist) <= maxDist) {
          tokenScore += 30;
          break;
        }
      }
      const pubWords = publisherText.split(/\s+/);
      for (const pw of pubWords) {
        if (Math.abs(pw.length - token.length) <= maxDist && levenshtein(pw, token, maxDist) <= maxDist) {
          tokenScore += 25;
          break;
        }
      }
    }

    // Semantic concept expansions
    const expansions = CONCEPT_EXPANSIONS[token] || [];
    for (const exp of expansions) {
      if (titleText.includes(exp)) tokenScore += 30;
      if (categoryText.includes(exp)) tokenScore += 30;
      if (publisherText.includes(exp)) tokenScore += 25;
      if (locationText.includes(exp)) tokenScore += 20;
      if (tagsText.includes(exp)) tokenScore += 15;
      if (descText.includes(exp)) tokenScore += 10;
    }

    if (tokenScore > 0) {
      matchedMeaningfulCount++;
      score += tokenScore;
    }
  }

  if (matchedMeaningfulCount > 1) {
    score += matchedMeaningfulCount * 30;
  }

  return score;
}

function i18nValues(value: any): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.values(value).map((v) => String(v)).filter(Boolean);
}

function collectPublicationDestinations(publications: any[]) {
  const values = new Map<string, string>();
  const addDestination = (value: unknown) => {
    const raw = String(value ?? "").trim();
    if (!raw) return;
    const label = raw.replace(/^[A-Za-z]{2}\s+/, "").trim() || raw;
    const key = norm(label);
    if (!key || values.has(key)) return;
    values.set(key, label);
  };

  publications.forEach((publication) => {
    addDestination((publication as any)?.country);

    const destinationCountries = Array.isArray((publication as any)?.fields?.destinationCountries)
      ? (publication as any).fields.destinationCountries
      : [];
    destinationCountries.forEach((entry: unknown) => addDestination(entry));

    const travelDestinations = Array.isArray((publication as any)?.fields?.travelDestinations)
      ? (publication as any).fields.travelDestinations
      : [];
    travelDestinations.forEach((entry: any) => addDestination(entry?.country));
  });

  return Array.from(values.values()).sort((a, b) => a.localeCompare(b, "es"));
}
const CACHE_TTL = 30000; // 30 seconds
const publicationsCache = new Map<string, { data: any[]; timestamp: number }>();
let cachedGroups: { data: any[]; timestamp: number } | null = null;
let cachedCategories: { data: any[]; timestamp: number } | null = null;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const page = toInt(url.searchParams.get("page"), 1);
  const perPage = Math.min(toInt(url.searchParams.get("perPage"), 12), 50);

  const status = url.searchParams.get("status") ?? "active";

  const rawCategory = url.searchParams.get("category");
  const rawSubcategory = url.searchParams.get("subcategory");
  const country = url.searchParams.get("country");
  const primaryGroupKey = String(url.searchParams.get("primaryGroupKey") ?? "").trim();
  const excludePrimaryGroupKey = splitCsv(url.searchParams.get("excludePrimaryGroupKey")).map(norm);
  const destinationCountry = url.searchParams.get("destinationCountry");
  const passportCountry = country;
  const resolvedDestination = destinationCountry;
  const city = url.searchParams.get("city");
  const q = url.searchParams.get("q");
  const sort = url.searchParams.get("sort") ?? "relevance";
  const pricePreset = url.searchParams.get("pricePreset");
  const priceMin = url.searchParams.get("priceMin");
  const priceMax = url.searchParams.get("priceMax");
  const priceCurrency = String(url.searchParams.get("priceCurrency") ?? "").trim().toUpperCase();
  const taxonomyTypeList = splitCsv(url.searchParams.get("taxonomyType")).map(norm);

  const nowTime = Date.now();

  let dynamicGroups: any[];
  if (cachedGroups && nowTime - cachedGroups.timestamp < CACHE_TTL) {
    dynamicGroups = cachedGroups.data;
  } else {
    dynamicGroups = await prisma.filterGroup.findMany({
      include: { options: true },
    });
    cachedGroups = { data: dynamicGroups, timestamp: nowTime };
  }
  const dynamicKeys = dynamicGroups.map((g) => g.key).filter((k) => k && k !== "price");

  let categoryTaxonomyTypes: any[];
  if (cachedCategories && nowTime - cachedCategories.timestamp < CACHE_TTL) {
    categoryTaxonomyTypes = cachedCategories.data;
  } else {
    categoryTaxonomyTypes = await prisma.category.findMany({
      select: { id: true, description: true, taxonomyType: true, parentId: true, blockId: true },
    });
    cachedCategories = { data: categoryTaxonomyTypes, timestamp: nowTime };
  }
  const knownCategoryLabels = categoryTaxonomyTypes.map((category) => String(category.description ?? "")).filter(Boolean);
  const categoryList = splitCsvWithKnownValues(rawCategory, knownCategoryLabels);
  const subcategoryList = splitCsvWithKnownValues(rawSubcategory, knownCategoryLabels);

  const taxonomyTypeByCategory = new Map<string, string>();
  const categoryIdByNormalizedLabel = new Map<string, string>();
  const categoryLabelById = new Map<string, string>();
  const categoryBlockKeyByNormalizedLabel = new Map<string, string>();
  const childrenByParentId = new Map<string, string[]>();
  categoryTaxonomyTypes.forEach((c) => {
    const normalizedLabel = norm(c.description);
    if (c.description && c.taxonomyType) {
      taxonomyTypeByCategory.set(normalizedLabel, String(c.taxonomyType));
    }
    if (c.id && c.description) {
      categoryIdByNormalizedLabel.set(normalizedLabel, c.id);
      categoryLabelById.set(c.id, normalizedLabel);
      categoryBlockKeyByNormalizedLabel.set(
        normalizedLabel,
        c.blockId ? `block:${c.blockId}` : `taxonomy:${normalizeTaxonomyTypeKey(String(c.taxonomyType ?? "")) || "category"}`
      );
    }
    if (c.parentId && c.id) {
      const siblings = childrenByParentId.get(c.parentId) ?? [];
      siblings.push(c.id);
      childrenByParentId.set(c.parentId, siblings);
    }
  });

  const descendantCategoryLabels = new Map<string, Set<string>>();
  const descendantsForLabel = (label: string) => {
    const normalized = norm(label);
    const cached = descendantCategoryLabels.get(normalized);
    if (cached) return cached;

    const rootId = categoryIdByNormalizedLabel.get(normalized);
    const collected = new Set<string>(normalized ? [normalized] : []);
    if (!rootId) {
      descendantCategoryLabels.set(normalized, collected);
      return collected;
    }

    const queue = [rootId];
    const seen = new Set<string>(queue);
    while (queue.length) {
      const currentId = queue.shift()!;
      const currentLabel = categoryLabelById.get(currentId);
      if (currentLabel) collected.add(currentLabel);
      const children = childrenByParentId.get(currentId) ?? [];
      children.forEach((childId) => {
        if (seen.has(childId)) return;
        seen.add(childId);
        queue.push(childId);
      });
    }

    descendantCategoryLabels.set(normalized, collected);
    return collected;
  };

  const groupSelectedCategoryLabels = (labels: string[]) => {
    const grouped = new Map<string, string[]>();
    labels.map(norm).filter(Boolean).forEach((label) => {
      const groupKey = categoryBlockKeyByNormalizedLabel.get(label) ?? `unknown:${label}`;
      grouped.set(groupKey, [...(grouped.get(groupKey) ?? []), label]);
    });
    return Array.from(grouped.values());
  };

  const publicationMatchesSelectedCategory = (
    wantedCategory: string,
    categoryValues: string[],
    subcategoryValues: string[],
    flexibleValues: string[],
  ) => {
    const wanted = norm(wantedCategory);
    if (!wanted) return true;
    const allowedLabels = descendantsForLabel(wanted);
    return (
      categoryValues.some((value) => allowedLabels.has(value)) ||
      subcategoryValues.some((value) => allowedLabels.has(value)) ||
      flexibleValues.some((value) => allowedLabels.has(value))
    );
  };

  const optionIdByGroupValue = new Map<string, Map<string, Set<string>>>();
  for (const group of dynamicGroups) {
    const valueMap = new Map<string, Set<string>>();
    for (const option of group.options) {
      const valueKey = norm(option.value);
      if (!valueKey) continue;
      if (!valueMap.has(valueKey)) valueMap.set(valueKey, new Set());
      valueMap.get(valueKey)!.add(option.id);
    }
    optionIdByGroupValue.set(group.key, valueMap);
  }

  const similarPassportPrestaciones = new Set<string>();
  if (!resolvedDestination && passportCountry) {
    let similarPassportServices: Array<{
      country: string | null;
      taxonomyType: string | null;
      category: string | null;
      whatSearching: string | null;
    }> = [];

    try {
      similarPassportServices = await prisma.$queryRaw<Array<{
        country: string | null;
        taxonomyType: string | null;
        category: string | null;
        whatSearching: string | null;
      }>>`
        SELECT country, "typeForm" as taxonomyType, category, "whatSearching"
        FROM travel_services
        ORDER BY "createdAt" DESC
        LIMIT 200
      `;
    } catch {
      similarPassportServices = await prisma.$queryRaw<Array<{
        country: string | null;
        taxonomyType: string | null;
        category: string | null;
        whatSearching: string | null;
      }>>`
        SELECT country, "taxonomyType" as taxonomyType, category, "whatSearching"
        FROM travel_services
        ORDER BY "createdAt" DESC
        LIMIT 200
      `;
    }

    const normalizedPassportCountry = norm(passportCountry);
    similarPassportServices.forEach((service) => {
      if (norm(service.country) !== normalizedPassportCountry) return;
      if (!["prestacion", "prestaciones"].includes(norm(service.taxonomyType))) return;
      parseMultiField(service.category).forEach((value) => {
        const normalized = norm(value);
        if (normalized) similarPassportPrestaciones.add(normalized);
      });
      parseMultiField(service.whatSearching).forEach((value) => {
        const normalized = norm(value);
        if (normalized) similarPassportPrestaciones.add(normalized);
      });
    });
  }

  const hasQueryParam = (key: string) => Boolean(url.searchParams.get(key));
  const taxonomyTypeKeysFromCategories = new Set(
    categoryTaxonomyTypes
      .map((entry) => normalizeTaxonomyTypeKey(String(entry.taxonomyType ?? "")))
      .filter(Boolean)
  );
  const candidateTaxonomyTypeKeys = [
    ...taxonomyTypeKeysFromCategories,
    "actividad",
    "tipos",
    "modalidad",
    "idiomas",
    "prestacion",
    "destino",
    "voluntariado",
  ];
  const dynamicKeysSet = new Set([...dynamicKeys, ...candidateTaxonomyTypeKeys.filter(hasQueryParam)]);
  const allDynamicKeys = Array.from(dynamicKeysSet);
  const hasExplicitPublicationFilter = Boolean(
    q ||
      categoryList.length ||
      subcategoryList.length ||
      taxonomyTypeList.length ||
      allDynamicKeys.some((key) => Boolean(url.searchParams.get(key)))
  );

  const publicationValuesByTaxonomyType = (publication: any, rawKey: string) => {
    const key = normalizeTaxonomyTypeKey(rawKey);
    const fields = (publication as any).fields ?? {};
    const values: string[] = [];
    const pushMany = (items: string[]) => {
      for (const item of items) {
        const normalized = norm(item);
        if (normalized) values.push(normalized);
      }
    };

    if (key === "actividad") {
      pushMany(parseMultiField(fields.providerActivities));
      pushMany(parseMultiField(fields.providerActivity));
    }
    if (key === "tipos") {
      pushMany(parseMultiField(fields.providerTypes));
      pushMany(parseMultiField(fields.providerType));
    }
    if (key === "modalidad") {
      pushMany(parseMultiField(fields.providerModalities));
      pushMany(parseMultiField(fields.providerModality));
    }
    if (key === "idiomas") {
      pushMany(parseMultiField((publication as any).languages));
      pushMany(parseMultiField(fields.languages));
    }
    if (key === "prestacion") {
      pushMany(parseMultiField(fields.prestaciones));
    }

    const fieldCategorySelections = Array.isArray((publication as any)?.fields?.categorySelections)
      ? (publication as any).fields.categorySelections.map((entry: any) => norm(String(entry ?? ""))).filter(Boolean)
      : [];
    const fieldSubcategorySelections = Array.isArray((publication as any)?.fields?.subcategorySelections)
      ? (publication as any).fields.subcategorySelections.map((entry: any) => norm(String(entry ?? ""))).filter(Boolean)
      : [];
    const categoryValues = Array.from(new Set([norm((publication as any).category), ...fieldCategorySelections].filter(Boolean)));
    const subcategoryValues = Array.from(
      new Set([norm((publication as any).subcategory), ...fieldSubcategorySelections].filter(Boolean))
    );
    categoryValues.forEach((categoryValue) => {
      const categoryType = normalizeTaxonomyTypeKey(taxonomyTypeByCategory.get(categoryValue) ?? "");
      if (categoryType === key && categoryValue) values.push(categoryValue);
    });
    subcategoryValues.forEach((subcategoryValue) => {
      const subcategoryType = normalizeTaxonomyTypeKey(taxonomyTypeByCategory.get(subcategoryValue) ?? "");
      if (subcategoryType === key && subcategoryValue) values.push(subcategoryValue);
    });

    const filterMatches = ((publication as any).filterOptions ?? []).filter((entry: any) => {
      const tf = normalizeTaxonomyTypeKey(String(entry?.filterOption?.group?.taxonomyType ?? ""));
      return tf === key;
    });
    for (const entry of filterMatches) {
      const option = entry?.filterOption ?? {};
      pushMany(parseMultiField(option.value));
      pushMany(parseMultiField(option.label));
    }

    return Array.from(new Set(values));
  };

  const firstOrderedFilter = (() => {
    for (const [rawKey, rawValue] of url.searchParams.entries()) {
      const key = normalizeTaxonomyTypeKey(rawKey);
      if (!["category", "subcategory", ...allDynamicKeys.map(normalizeTaxonomyTypeKey)].includes(key)) continue;
      const values = (
        key === "category" || key === "subcategory"
          ? splitCsvWithKnownValues(rawValue, knownCategoryLabels)
          : splitCsv(rawValue)
      )
        .map(norm)
        .filter(Boolean);
      if (values.length) return { key, values };
    }
    return null;
  })();

  const publicationFlexibleValues = (publication: any) => {
    const fields = (publication as any)?.fields ?? {};
    const values: string[] = [];
    const addMany = (items: any[]) => {
      items.forEach((item) => {
        const normalized = norm(String(item ?? ""));
        if (normalized) values.push(normalized);
      });
    };

    addMany([
      (publication as any).category,
      (publication as any).subcategory,
      ...(Array.isArray(fields.categorySelections) ? fields.categorySelections : []),
      ...(Array.isArray(fields.subcategorySelections) ? fields.subcategorySelections : []),
    ]);

    addMany(
      ((publication as any).filterOptions ?? []).flatMap((entry: any) => [
        entry?.filterOption?.value,
        entry?.filterOption?.label,
      ])
    );

    for (const key of ["actividad", "tipos", "modalidad", "idiomas", "prestacion"]) {
      addMany(publicationValuesByTaxonomyType(publication, key));
    }

    return Array.from(new Set(values));
  };

  let all: any[];
  const cacheKey = status || "all";
  const cachedPubs = publicationsCache.get(cacheKey);

  if (cachedPubs && nowTime - cachedPubs.timestamp < CACHE_TTL) {
    all = cachedPubs.data;
  } else {
    all = await prisma.publication.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ featured: "desc" }, { createdAt: "desc" }],
      include: {
        filterOptions: {
          include: {
            filterOption: {
              include: {
                group: {
                  select: { taxonomyType: true },
                },
              },
            },
          },
        },
      },
    });
    publicationsCache.set(cacheKey, { data: all, timestamp: nowTime });
  }

  if (url.searchParams.get("destinationsOnly")) {
    return NextResponse.json({ items: collectPublicationDestinations(all.filter((p) => norm((p as any).category) !== norm(HOME_HOW_TAG))) });
  }

  const filtered = all.filter((p) => {
    const isHomeHowEntry = norm((p as any).category) === norm(HOME_HOW_TAG);
    const isExplicitHomeHowRequest = norm(rawCategory) === norm(HOME_HOW_TAG);
    if (isHomeHowEntry && !isExplicitHomeHowRequest) {
      return false;
    }

    const publicationPrimaryGroupKey = norm((p as any).primaryGroupKey);
    if (primaryGroupKey && publicationPrimaryGroupKey !== norm(primaryGroupKey)) {
      return false;
    }
    if (excludePrimaryGroupKey.length && excludePrimaryGroupKey.includes(publicationPrimaryGroupKey)) {
      return false;
    }

    const expiration = (p as any).expiration;
    if (expiration) {
      const exp = new Date(expiration);
      if (!Number.isNaN(exp.getTime()) && exp.getTime() < Date.now()) {
        return false;
      }
    }
    if (subcategoryList.length || categoryList.length) {
      const fieldCategorySelections = Array.isArray((p as any)?.fields?.categorySelections)
        ? (p as any).fields.categorySelections.map((entry: any) => norm(String(entry ?? ""))).filter(Boolean)
        : [];
      const fieldSubcategorySelections = Array.isArray((p as any)?.fields?.subcategorySelections)
        ? (p as any).fields.subcategorySelections.map((entry: any) => norm(String(entry ?? ""))).filter(Boolean)
        : [];
      const categoryValues = Array.from(new Set([norm((p as any).category), ...fieldCategorySelections].filter(Boolean)));
      const subcategoryValues = Array.from(new Set([norm((p as any).subcategory), ...fieldSubcategorySelections].filter(Boolean)));
      const flexibleValues = publicationFlexibleValues(p);
      const wantedSubs = subcategoryList.map(norm);
      const wantedCatGroups = groupSelectedCategoryLabels(categoryList);
      if (wantedSubs.length && !wantedSubs.some((wantedSub) => subcategoryValues.includes(wantedSub))) return false;
      if (
        categoryList.length > 1 &&
        !categoryList.every((wantedCat) =>
          publicationMatchesSelectedCategory(wantedCat, categoryValues, subcategoryValues, flexibleValues)
        )
      ) {
        return false;
      }
      if (
        categoryList.length <= 1 &&
        wantedCatGroups.length &&
        !wantedCatGroups.every((wantedCatsInGroup) =>
          wantedCatsInGroup.some((wantedCat) =>
            publicationMatchesSelectedCategory(wantedCat, categoryValues, subcategoryValues, flexibleValues)
          )
        )
      ) {
        return false;
      }
    }

    if (firstOrderedFilter) {
      const wanted = firstOrderedFilter.values;
      let candidateValues: string[] = [];
      if (firstOrderedFilter.key === "category") {
        const fields = (p as any)?.fields ?? {};
        candidateValues = [
          norm((p as any).category),
          norm((p as any).subcategory),
          ...(Array.isArray(fields.categorySelections) ? fields.categorySelections.map((entry: any) => norm(String(entry ?? ""))) : []),
          ...(Array.isArray(fields.subcategorySelections) ? fields.subcategorySelections.map((entry: any) => norm(String(entry ?? ""))) : []),
          ...publicationFlexibleValues(p),
        ].filter(Boolean);
      } else if (firstOrderedFilter.key === "subcategory") {
        const fields = (p as any)?.fields ?? {};
        candidateValues = [
          norm((p as any).subcategory),
          ...(Array.isArray(fields.subcategorySelections) ? fields.subcategorySelections.map((entry: any) => norm(String(entry ?? ""))) : []),
        ].filter(Boolean);
      } else {
        candidateValues = publicationValuesByTaxonomyType(p, firstOrderedFilter.key);
      }
      if (firstOrderedFilter.key === "category") {
        const matchesFirstCategory = wanted.some((value) => {
          const allowedLabels = descendantsForLabel(value);
          return candidateValues.some((candidate) => allowedLabels.has(candidate));
        });
        if (!matchesFirstCategory) return false;
      } else if (!wanted.some((value) => candidateValues.includes(value))) {
        return false;
      }
    }

    if (taxonomyTypeList.length) {
      const subKey = norm((p as any).subcategory);
      const catKey = norm((p as any).category);
      const mapped = taxonomyTypeByCategory.get(subKey) || taxonomyTypeByCategory.get(catKey) || "";
      if (!mapped || !taxonomyTypeList.includes(norm(mapped))) return false;
    }

    if (passportCountry && (p as any).primaryGroupKey !== "prestacion") {
      const target = norm(passportCountry);
      const fields = (p as any).fields ?? {};
      const rawMode = String(fields?.receivingCountriesMode ?? "").toLowerCase();
      const legacyAll = fields?.receivingCountriesAll;
      let mode: "all" | "only" | "except" = "all";
      if (rawMode === "all" || rawMode === "only" || rawMode === "except") {
        mode = rawMode;
      } else if (legacyAll === false) {
        mode = "only";
      }

      const receivingCountries = Array.isArray(fields?.receivingCountries)
        ? fields.receivingCountries.map((c: any) => norm(String(c)))
        : [];

      if (mode === "only" && receivingCountries.length && !receivingCountries.includes(target)) {
        return false;
      }
      if (mode === "except" && receivingCountries.length && receivingCountries.includes(target)) {
        return false;
      }
    }

    if (resolvedDestination) {
      const target = norm(resolvedDestination);
      const destinations = Array.isArray((p as any).fields?.destinationCountries)
        ? (p as any).fields.destinationCountries.map((d: any) => norm(String(d)))
        : [];
      const travelCountries = Array.isArray((p as any).fields?.travelDestinations)
        ? (p as any).fields.travelDestinations
            .map((d: any) => norm(String(d?.country ?? "")))
            .filter(Boolean)
        : [];
      const matchesDestination =
        (destinations.length > 0 && destinations.includes(target)) ||
        (travelCountries.length > 0 && travelCountries.includes(target)) ||
        norm((p as any).country) === target;
      if (!matchesDestination) return false;
    }
    if (
      !resolvedDestination &&
      !hasExplicitPublicationFilter &&
      similarPassportPrestaciones.size &&
      (p as any).primaryGroupKey === "prestacion"
    ) {
      const prestacionValues = publicationValuesByTaxonomyType(p, "prestacion").map(norm).filter(Boolean);
      if (prestacionValues.length && !prestacionValues.some((value: any) => similarPassportPrestaciones.has(value))) {
        return false;
      }
    }
    if (city) {
      const targetCity = norm(city);
      const travelCities = Array.isArray((p as any).fields?.travelDestinations)
        ? (p as any).fields.travelDestinations
            .map((d: any) => norm(String(d?.city ?? "")))
            .filter(Boolean)
        : [];
      const headquarterCities = Array.isArray((p as any).fields?.headquarterLocations)
        ? (p as any).fields.headquarterLocations
            .map((d: any) => norm(String(d?.city ?? "")))
            .filter(Boolean)
        : [];
      if (
        norm((p as any).city) !== targetCity &&
        !travelCities.includes(targetCity) &&
        !headquarterCities.includes(targetCity)
      ) {
        return false;
      }
    }

    const selectedOptionIds = new Set((p as any).filterOptions?.map((x: any) => x.filterOptionId) ?? []);
    for (const key of allDynamicKeys) {
      const raw = url.searchParams.get(key);
      if (!raw) continue;
      const wantedValues = splitCsv(raw).map(norm).filter(Boolean);
      if (!wantedValues.length) continue;

      const valueMap = optionIdByGroupValue.get(key);
      const wantedIds = new Set<string>();
      if (valueMap) {
        for (const v of wantedValues) {
          const ids = valueMap.get(v);
          if (ids) ids.forEach((id) => wantedIds.add(id));
        }
      }

      let ok = false;
      if (wantedIds.size) {
        for (const id of selectedOptionIds) {
          if (wantedIds.has(id)) {
            ok = true;
            break;
          }
        }
      }

      if (!ok) {
        const publicationValues = publicationValuesByTaxonomyType(p, key);
        ok = wantedValues.some((wanted) => publicationValues.includes(wanted));
      }

      if (!ok) {
        const flexibleValues = publicationFlexibleValues(p);
        ok = wantedValues.some((wanted) => flexibleValues.includes(wanted));
      }

      if (!ok) return false;
    }

    if (q) {
      const smartScore = calculateSmartSearchScore(p, q);
      if (smartScore <= 0) return false;
      (p as any)._smartScore = smartScore;
    }

    // Price
    const priceNum = parseMoney((p as any).price);
    const mainCurrency = toCurrencyCode((p as any).currency);
    const targetCurrency = toCurrencyCode(priceCurrency);
    const overrides = Array.isArray((p as any).fields?.priceByCurrency)
      ? (p as any).fields.priceByCurrency
      : [];
    const overrideForTarget = targetCurrency
      ? overrides.find((entry: any) => toCurrencyCode(entry?.currency) === targetCurrency)
      : null;
    const overrideAmount = parseMoney(String(overrideForTarget?.amount ?? ""));
    const comparablePrice = (() => {
      if (targetCurrency && Number.isFinite(overrideAmount)) return overrideAmount;
      if (!targetCurrency) return priceNum;
      if (!Number.isFinite(priceNum) || !mainCurrency) return priceNum;
      if (mainCurrency === targetCurrency) return priceNum;
      return Math.round(convertAmount(priceNum, mainCurrency, targetCurrency));
    })();

    if (pricePreset) {
      const presets = splitCsv(pricePreset).map(norm);
      const isNumeric = Number.isFinite(comparablePrice);
      const presetOk = presets.some((preset) => {
        if (preset === "negotiable") return !isNumeric;
        const match = preset.match(/^(\d+)\s*-\s*(\d+)$/);
        if (match) {
          if (!isNumeric) return false;
          const rawMin = parseMoney(match[1]);
          const rawMax = parseMoney(match[2]);
          const min = targetCurrency
            ? Math.round(convertAmount(rawMin, "ARS", targetCurrency))
            : rawMin;
          const max = targetCurrency
            ? Math.round(convertAmount(rawMax, "ARS", targetCurrency))
            : rawMax;
          return comparablePrice >= min && comparablePrice <= max;
        }
        const openRange = preset.match(/^(\d+)\+$/);
        if (openRange) {
          if (!isNumeric) return false;
          const rawMin = parseMoney(openRange[1]);
          const min = targetCurrency
            ? Math.round(convertAmount(rawMin, "ARS", targetCurrency))
            : rawMin;
          return comparablePrice >= min;
        }
        return false;
      });
      if (!presetOk) return false;
    }

    if (priceMin && Number.isFinite(comparablePrice)) {
      const min = parseMoney(priceMin);
      if (Number.isFinite(min) && comparablePrice < min) return false;
    }
    if (priceMax && Number.isFinite(comparablePrice)) {
      const max = parseMoney(priceMax);
      if (Number.isFinite(max) && comparablePrice > max) return false;
    }
    return true;
  });

  const total = filtered.length;
  if (sort === "priceAsc") {
    filtered.sort((a, b) => {
      const pa = parseMoney((a as any).price);
      const pb = parseMoney((b as any).price);
      const va = Number.isFinite(pa) ? pa : -1;
      const vb = Number.isFinite(pb) ? pb : -1;
      return va - vb;
    });
  } else if (sort === "priceDesc") {
    filtered.sort((a, b) => {
      const pa = parseMoney((a as any).price);
      const pb = parseMoney((b as any).price);
      const va = Number.isFinite(pa) ? pa : Number.POSITIVE_INFINITY;
      const vb = Number.isFinite(pb) ? pb : Number.POSITIVE_INFINITY;
      return vb - va;
    });
  } else if (q) {
    filtered.sort((a, b) => {
      const sa = Number((a as any)._smartScore ?? 0);
      const sb = Number((b as any)._smartScore ?? 0);
      if (sb !== sa) return sb - sa;
      const fa = (a as any).featured ? 1 : 0;
      const fb = (b as any).featured ? 1 : 0;
      if (fb !== fa) return fb - fa;
      const da = new Date((a as any).createdAt ?? 0).getTime() || 0;
      const db = new Date((b as any).createdAt ?? 0).getTime() || 0;
      return db - da;
    });
  }
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * perPage;
  const items = filtered.slice(start, start + perPage);

  return NextResponse.json({
    ok: true,
    page: safePage,
    perPage,
    total,
    totalPages,
    items,
  }, {
    headers: {
      "Cache-Control": "public, max-age=15, s-maxage=15, stale-while-revalidate=15",
    },
  });
}
