import { publicPublication } from "@/app/lib/publicPublication";
import { choosePublicationLocation, publicationLocations, locationCityMatches, type PublicationLocation } from "@/app/lib/publicationLocations";
import { publicationMatchesPassport, normalizePassportCountryKey } from "@/app/lib/passportFilter";
import { rankPublishedOffers, expandQueryWithAI, calculateSmartSearchScore, parseContextualIntent, resolveSearchConstraints, matchesSearchConstraints, queryWithSelectedDestination, verifyInstitutionCareerOffering } from "@/app/lib/aiSmartSearch";
import { publicationListResponse } from "@/app/lib/publicationListMedia";
import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { prisma } from "@/app/lib/prisma";
import { convertAmount, getDefaultCurrencyForCountry, parseAmount, type CurrencyCode } from "@/app/lib/currency";
import { getAdminFromCookie } from "@/app/api/_lib/auth";
import { rateLimitShared, rateLimitSharedGlobal, withConcurrencyLimit } from "@/app/api/_lib/security";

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

function parseMultiField(value: any, knownValues: string[] = []): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? "").trim()).filter(Boolean);
  const raw = String(value ?? "").trim();
  if (!raw) return [];
  if (knownValues.length) return splitCsvWithKnownValues(raw, knownValues);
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
  const parsed = parseAmount(value);
  return parsed == null ? NaN : parsed;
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

function fuzzyIncludes(haystack: string, needleRaw: string) {
  const needle = norm(needleRaw);
  if (!needle) return true;

  const text = norm(haystack);
  if (!text) return false;

  if (text.includes(needle)) return true;

  const qWords = needle.split(/\s+/).filter(Boolean);
  if (!qWords.length) return true;

  const tokens = text
    .split(/[^\p{L}\p{N}]+/gu)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  for (const w of qWords) {
    const max = w.length <= 4 ? 1 : w.length <= 7 ? 2 : 3;
    let ok = false;
    for (const t of tokens) {
      if (Math.abs(t.length - w.length) > max) continue;
      if (levenshtein(t, w, max) <= max) {
        ok = true;
        break;
      }
    }
    if (!ok) return false;
  }
  return true;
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
    const pgk = String((publication as any)?.primaryGroupKey ?? "").trim().toLowerCase();
    const cat = String((publication as any)?.category ?? "").trim().toLowerCase();
    if (pgk === "prestacion" || pgk === "home-how-it-works" || cat === "home-how-it-works") return;

    const directCountry = String((publication as any)?.country ?? "").trim();
    if (directCountry) {
      addDestination(directCountry);
      return;
    }

    const travelDestinations = Array.isArray((publication as any)?.fields?.travelDestinations)
      ? (publication as any).fields.travelDestinations
      : [];
    travelDestinations.forEach((entry: any) => addDestination(entry?.country));
  });

  return Array.from(values.values()).sort((a, b) => a.localeCompare(b, "es"));
}
const CACHE_TTL = 30000; // 30 seconds
const publicationsCache = new Map<string, { data: any[]; timestamp: number }>();


export async function GET(req: Request) {
  const admin = await getAdminFromCookie(req);
  const isAdmin = Boolean(admin);

  const url = new URL(req.url);
  const page = toInt(url.searchParams.get("page"), 1);
  const maxPerPage = url.searchParams.get("media") === "compact" ? 120 : 50;
  const perPage = Math.min(toInt(url.searchParams.get("perPage"), 12), maxPerPage);

  const rawStatus = url.searchParams.get("status");
  const status = (isAdmin && rawStatus) ? (rawStatus === "all" ? undefined : rawStatus) : "active";

  const rawCategory = url.searchParams.get("category");
  const rawSubcategory = url.searchParams.get("subcategory");
  const country = url.searchParams.get("country");
  const primaryGroupKey = String(url.searchParams.get("primaryGroupKey") ?? "").trim();
  const excludePrimaryGroupKey = splitCsv(url.searchParams.get("excludePrimaryGroupKey")).map(norm);
  const destinationCountry = url.searchParams.get("destinationCountry");
  const passportCountry = country;
  const city = url.searchParams.get("city");
  const q = url.searchParams.get("q");
  const requestedSmartQuery = url.searchParams.get("smartSearch") === "1" && status === "active" ? queryWithSelectedDestination(q?.trim().slice(0, 450) || "",destinationCountry) : "";
  let smartQuery = requestedSmartQuery || "";
  let smartSearchStatus: "active" | "rate-limited" | "busy" | "timeout" | "off" = smartQuery ? "active" : "off";
  if (smartQuery && !isAdmin) {
    const ipLimited = await rateLimitShared(req, "publications_smart_search", 20, 60_000);
    const globalLimited = ipLimited ? null : await rateLimitSharedGlobal("publications_smart_search_global", 120, 60_000);
    if (ipLimited || globalLimited) {
      smartQuery = "";
      smartSearchStatus = "rate-limited";
    }
  }
  const resolvedDestination = destinationCountry || null;
  const sort = url.searchParams.get("sort") ?? "relevance";
  const pricePreset = url.searchParams.get("pricePreset");
  const priceMin = url.searchParams.get("priceMin");
  const priceMax = url.searchParams.get("priceMax");
  const priceCurrency = String(url.searchParams.get("priceCurrency") ?? "").trim().toUpperCase();
  const taxonomyTypeList = splitCsv(url.searchParams.get("taxonomyType")).map(norm);

  const nowTime = Date.now();

  // Read the current catalog on each request, including across serverless instances.
  const [dynamicGroups, categoryTaxonomyTypes] = await Promise.all([
    prisma.filterGroup.findMany({ orderBy: { id: "asc" }, include: { options: { orderBy: { id: "asc" } } } }),
    prisma.category.findMany({
      orderBy: { id: "asc" },
      select: { id: true, description: true, descriptionI18n: true, taxonomyType: true, parentId: true, blockId: true, isPublicVisible: true, isPrimaryCategory: true },
    }),
  ]);
  const dynamicKeys = dynamicGroups.map(g => g.key).filter(k => k && k !== "price");
  const taxonomyVersion = createHash("sha256")
    .update(JSON.stringify([dynamicGroups, categoryTaxonomyTypes]))
    .digest("hex");
  const publicGroups = dynamicGroups.filter(g => g.isPublicVisible !== false && g.key !== "price");
  const taxonomyLabels = Array.from(new Set([
    ...categoryTaxonomyTypes
      .filter(c => c.isPublicVisible !== false && (!c.blockId || publicGroups.some(g => g.id === c.blockId)))
      .map(c => c.description),
    ...publicGroups.flatMap(g => [g.label, ...g.options.map(o => o.label)]),
  ].map(label => String(label ?? "").trim()).filter(Boolean)));
  const intent = requestedSmartQuery ? resolveSearchConstraints(smartQuery ? await expandQueryWithAI(smartQuery, { timeoutMs: 2400, taxonomyVersion, taxonomyLabels, selectedPassport: passportCountry || undefined, selectedDestination: destinationCountry || undefined }) : parseContextualIntent(requestedSmartQuery),passportCountry,destinationCountry) : null;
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
      pushMany(parseMultiField(fields.providerActivities, knownCategoryLabels));
      pushMany(parseMultiField(fields.providerActivity, knownCategoryLabels));
    }
    if (key === "tipos") {
      pushMany(parseMultiField(fields.providerTypes, knownCategoryLabels));
      pushMany(parseMultiField(fields.providerType, knownCategoryLabels));
    }
    if (key === "modalidad") {
      pushMany(parseMultiField(fields.providerModalities, knownCategoryLabels));
      pushMany(parseMultiField(fields.providerModality, knownCategoryLabels));
    }
    if (key === "idiomas") {
      pushMany(parseMultiField((publication as any).languages, knownCategoryLabels));
      pushMany(parseMultiField(fields.languages, knownCategoryLabels));
    }
    if (key === "prestacion") {
      pushMany(parseMultiField(fields.prestaciones, knownCategoryLabels));
    }

    const parseFieldValues = (val: unknown): string[] => {
      if (Array.isArray(val)) return val.flatMap((entry) => splitCsvWithKnownValues(String(entry ?? ""), knownCategoryLabels).map(norm)).filter(Boolean);
      if (typeof val === "string" && val.trim()) return splitCsvWithKnownValues(val, knownCategoryLabels).map(norm).filter(Boolean);
      return [];
    };
    const pubFields = ((publication as any)?.fields && typeof (publication as any).fields === "object") ? (publication as any).fields : {};
    const categoryValues = Array.from(
      new Set([
        ...parseFieldValues((publication as any).category),
        ...parseFieldValues(pubFields.category),
        ...parseFieldValues(pubFields.categories),
        ...parseFieldValues(pubFields.categorySelections),
      ])
    );
    const subcategoryValues = Array.from(
      new Set([
        ...parseFieldValues((publication as any).subcategory),
        ...parseFieldValues(pubFields.subcategory),
        ...parseFieldValues(pubFields.subcategories),
        ...parseFieldValues(pubFields.subcategorySelections),
      ])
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

  const NON_CATEGORY_TAXONOMY_TYPES = new Set([
    "actividad",
    "tipos",
    "tipo",
    "modalidad",
    "modalidades",
    "idiomas",
    "idioma",
  ]);

  // Category-scoped values ONLY: never mix providerActivities/sector, providerTypes, modalities or languages
  // into category matching (prevents e.g. providerActivity "Comercio y atención al público" matching "Empleos temporales").
  const publicationCategoryFlexibleValues = (publication: any) => {
    const fields = ((publication as any)?.fields && typeof (publication as any).fields === "object")
      ? (publication as any).fields
      : {};
    const values: string[] = [];
    const addMany = (items: any[]) => {
      items.forEach((item) => {
        if (Array.isArray(item)) {
          item.forEach((sub) => {
            splitCsvWithKnownValues(String(sub ?? ""), knownCategoryLabels).forEach((val) => {
              const normalized = norm(val);
              if (normalized) values.push(normalized);
            });
          });
        } else if (item) {
          splitCsvWithKnownValues(String(item ?? ""), knownCategoryLabels).forEach((val) => {
            const normalized = norm(val);
            if (normalized) values.push(normalized);
          });
        }
      });
    };

    addMany([
      (publication as any).category,
      (publication as any).subcategory,
      fields.category,
      fields.subcategory,
      fields.categories,
      fields.subcategories,
      fields.categorySelections,
      fields.subcategorySelections,
      fields.prestaciones,
    ]);

    addMany(
      ((publication as any).filterOptions ?? [])
        .filter((entry: any) => {
          const tf = normalizeTaxonomyTypeKey(String(entry?.filterOption?.group?.taxonomyType ?? ""));
          return !NON_CATEGORY_TAXONOMY_TYPES.has(tf);
        })
        .flatMap((entry: any) => [
          entry?.filterOption?.value,
          entry?.filterOption?.label,
        ])
    );

    return Array.from(new Set(values));
  };

  const publicationFlexibleValues = (publication: any) => {
    const values = [...publicationCategoryFlexibleValues(publication)];
    for (const key of ["actividad", "tipos", "modalidad", "idiomas", "prestacion"]) {
      values.push(...publicationValuesByTaxonomyType(publication, key));
    }
    return Array.from(new Set(values));
  };

  let all: any[];
  const cacheKey = JSON.stringify([status || "all", taxonomyVersion]);
  const cachedPubs = publicationsCache.get(cacheKey);

  if (cachedPubs && nowTime - cachedPubs.timestamp < CACHE_TTL) {
    all = cachedPubs.data;
  } else {
    all = await prisma.publication.findMany({
      where: { AND: [{ status: { not: "draft" } }, ...(status ? [{ status }] : [])] },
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
    if (publicationsCache.size >= 32) publicationsCache.delete(publicationsCache.keys().next().value!);
    publicationsCache.set(cacheKey, { data: all, timestamp: nowTime });
  }

  if (url.searchParams.get("destinationsOnly")) {
    return NextResponse.json({ items: collectPublicationDestinations(all.filter((p) => norm((p as any).category) !== norm(HOME_HOW_TAG))) });
  }

  let filtered = all.filter((p) => {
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
    const parseFieldValues = (val: unknown): string[] => {
      if (Array.isArray(val)) return val.flatMap((entry) => splitCsvWithKnownValues(String(entry ?? ""), knownCategoryLabels).map(norm)).filter(Boolean);
      if (typeof val === "string" && val.trim()) return splitCsvWithKnownValues(val, knownCategoryLabels).map(norm).filter(Boolean);
      return [];
    };
    const pFields = ((p as any)?.fields && typeof (p as any).fields === "object") ? (p as any).fields : {};
    const categoryValues = Array.from(
      new Set([
        ...parseFieldValues((p as any).category),
        ...parseFieldValues(pFields.category),
        ...parseFieldValues(pFields.categories),
        ...parseFieldValues(pFields.categorySelections),
      ])
    );
    const subcategoryValues = Array.from(
      new Set([
        ...parseFieldValues((p as any).subcategory),
        ...parseFieldValues(pFields.subcategory),
        ...parseFieldValues(pFields.subcategories),
        ...parseFieldValues(pFields.subcategorySelections),
      ])
    );

    if (subcategoryList.length || categoryList.length) {
      const flexibleValues = publicationCategoryFlexibleValues(p);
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
        candidateValues = [
          ...categoryValues,
          ...subcategoryValues,
          ...publicationCategoryFlexibleValues(p),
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

    const isSitemapView = url.searchParams.get("view") === "sitemap";
    const effectivePassport = passportCountry || intent?.targetPassport || "";
    if (!isSitemapView && !intent && (!isAdmin || Boolean(effectivePassport))) {
      if (!publicationMatchesPassport(p, effectivePassport)) {
        return false;
      }
    }

    if (intent && !matchesSearchConstraints(p,intent,destinationCountry)) return false;
    if (resolvedDestination && !intent) {
      const target = norm(resolvedDestination);
      const destinations = Array.isArray((p as any).fields?.destinationCountries)
        ? (p as any).fields.destinationCountries.map((d: any) => norm(String(d)))
        : [];
      const travelCountries = Array.isArray((p as any).fields?.travelDestinations)
        ? (p as any).fields.travelDestinations
            .map((d: any) => norm(String(d?.country ?? "")))
            .filter(Boolean)
        : [];
      const ownCountry = norm((p as any).country);
      const isGlobalPrestacion =
        publicationPrimaryGroupKey === "prestacion" &&
        destinations.filter(Boolean).length === 0 &&
        travelCountries.length === 0 &&
        !ownCountry;
      const matchesDestination =
        isGlobalPrestacion ||
        (destinations.length > 0 && destinations.includes(target)) ||
        (travelCountries.length > 0 && travelCountries.includes(target)) ||
        ownCountry === target;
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
      if (!publicationLocations(p).some(loc=>locationCityMatches(loc.city,targetCity))) {
        return false;
      }
    }

    const selectedOptionIds = new Set<string>(((p as any).filterOptions?.map((x: any) => String(x.filterOptionId)) ?? []));
    const strictTaxonomyKeys = new Set(["actividad", "tipos", "modalidad", "idiomas", "prestacion"]);
    for (const key of allDynamicKeys) {
      if (["category", "subcategory", "categoria", "subcategoria"].includes(key.toLowerCase())) continue;
      const raw = url.searchParams.get(key);
      if (!raw) continue;
      const wantedValues = splitCsvWithKnownValues(raw, knownCategoryLabels).map(norm).filter(Boolean);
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

      if (!ok && !strictTaxonomyKeys.has(normalizeTaxonomyTypeKey(key))) {
        const flexibleValues = publicationFlexibleValues(p);
        ok = wantedValues.some((wanted) => flexibleValues.includes(wanted));
      }

      if (!ok) return false;
    }

    if (q && !intent) {
      const hay = [
        (p as any).title,
        ...i18nValues((p as any).titleI18n),
        (p as any).description,
        ...i18nValues((p as any).descriptionI18n),
        (p as any).country,
        (p as any).city,
        (p as any).category,
        ...i18nValues((p as any).categoryI18n),
        (p as any).subcategory,
        ...i18nValues((p as any).subcategoryI18n),
        (p as any).publisherName,
        ...((p as any).fields?.travelDestinations ?? []).flatMap((d: any) => [
          d?.country,
          d?.city,
        ]),
        ...((p as any).fields?.headquarterLocations ?? []).flatMap((d: any) => [
          d?.country,
          d?.city,
        ]),
        ...(p as any).filterOptions?.map((fo: any) => fo.filterOption?.label ?? "") ?? [],
        ...(p as any).filterOptions?.flatMap((fo: any) => i18nValues(fo.filterOption?.labelI18n)) ?? [],
      ]
        .filter(Boolean)
        .join(" ");
      if (!fuzzyIncludes(hay, q)) return false;
    }

    // Price
    const priceNum = parseMoney((p as any).price);
    const mainCurrency = toCurrencyCode((p as any).currency);
    const explicitCurrency = priceCurrency === "ALL" ? null : toCurrencyCode(priceCurrency);
    const hasNumericPriceFilter = Boolean(priceMin || priceMax || pricePreset);
    const targetCurrency =
      explicitCurrency ??
      (priceCurrency !== "ALL" && hasNumericPriceFilter && (destinationCountry || country)
        ? getDefaultCurrencyForCountry(destinationCountry || country)
        : null);
    const overrides = Array.isArray((p as any).fields?.priceByCurrency)
      ? (p as any).fields.priceByCurrency
      : [];
    const overrideForTarget = targetCurrency
      ? overrides.find((entry: any) => toCurrencyCode(entry?.currency) === targetCurrency)
      : null;
    const overrideAmount = parseMoney(String(overrideForTarget?.amount ?? ""));
    const comparablePrice = (() => {
      if (targetCurrency && Number.isFinite(overrideAmount) && overrideAmount > 0) return overrideAmount;
      if (!Number.isFinite(priceNum) || priceNum <= 0 || !mainCurrency) return NaN;
      if (!targetCurrency || mainCurrency === targetCurrency) return priceNum;
      return Math.round(convertAmount(priceNum, mainCurrency, targetCurrency) * 100) / 100;
    })();
    const hasNumericPrice = Number.isFinite(comparablePrice) && comparablePrice > 0;

    if (pricePreset) {
      const presets = splitCsv(pricePreset).map(norm);
      const isNumeric = hasNumericPrice;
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

    const parsedMin = priceMin ? parseMoney(priceMin) : NaN;
    const parsedMax = priceMax ? parseMoney(priceMax) : NaN;
    if (priceMin && Number.isFinite(parsedMin)) {
      if (!hasNumericPrice || comparablePrice < parsedMin) return false;
    }
    if (priceMax && Number.isFinite(parsedMax)) {
      if (!hasNumericPrice || comparablePrice > parsedMax) return false;
    }
    return true;
  });

  // When live verification is busy, return only locally supported degree
  // matches; an absent website response is not a reason to discard real offers.
  const matchedLocations = new Map<string, PublicationLocation>();
  const recordMatchedLocation = (pub: any) => {
    const requested = intent?.targetCities?.length ? intent.targetCities : intent?.targetCity ? [intent.targetCity] : [];
    let cities = city ? [city] : requested;
    const countries = destinationCountry ? [destinationCountry] : intent?.targetCountries || [];
    if (intent?.requiredCareer && (intent.intents || [intent.intent]).includes("education")) {
      // A branch is not proof that a particular degree is taught there.
      const candidates = cities.length ? cities : publicationLocations(pub).map(loc=>loc.city).filter(Boolean);
      cities = candidates.filter(place=>verifyInstitutionCareerOffering(pub,intent.requiredCareer!,[place]).matches);
      if (!cities.length) return;
    }
    const loc = choosePublicationLocation(pub,cities,countries,normalizePassportCountryKey);
    if(loc && !intent?.excludedCities?.some(place=>locationCityMatches(loc.city,place))) matchedLocations.set(String(pub.id),loc);
  };
  const rankCatalogFallback = (query: string) => {
    if (!intent) return filtered;
    const career = intent.requiredCareer;
    const cities = intent.targetCities?.length ? intent.targetCities : intent.targetCity ? [intent.targetCity] : [];
    const academic = Boolean(career && (intent.intents || [intent.intent]).includes("education"));
    return filtered
      .filter(pub => !academic || verifyInstitutionCareerOffering(pub,career!,cities).matches)
      .map(pub=>({pub,score:calculateSmartSearchScore(pub,query,intent,destinationCountry)}))
      .filter(row=>row.score>0).sort((a,b)=>b.score-a.score).map(row=>row.pub);
  };
  if (intent && !smartQuery && requestedSmartQuery) filtered = rankCatalogFallback(requestedSmartQuery);
  if (smartQuery && intent) {
    const aiBudgetMs = 12000;
    // Keep the concurrency slot occupied until the actual work finishes, even if the HTTP caller times out.
    const ranking = withConcurrencyLimit("publications_ai_rank", 4, () => rankPublishedOffers(filtered, smartQuery, intent, destinationCountry));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rankResult = await Promise.race([
      ranking,
      new Promise<{ acquired: true; value: null }>(resolve => { timer = setTimeout(() => resolve({ acquired: true, value: null }), aiBudgetMs); }),
    ]).finally(() => { if (timer) clearTimeout(timer); });
    if (!rankResult.acquired || rankResult.value === null) {
      smartSearchStatus = !rankResult.acquired ? "busy" : "timeout";
      filtered = rankCatalogFallback(intent.catalogQuery || smartQuery);
    } else {
      const originals = new Map(filtered.map(pub => [pub.id, pub]));
      for (const {pub} of rankResult.value) recordMatchedLocation(pub);
      filtered = rankResult.value.map(({ pub }) => originals.get(pub.id)!);
    }
  }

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
  }
  // Facets come from the same eligible, ranked, filtered set before pagination.
  // Expose only public taxonomy fields, not descriptions, media or private metadata.
  const includeFacets = !isAdmin && status === "active" && url.searchParams.get("facets") === "1";
  const facetFields = ["category","categories","subcategory","subcategories","categorySelections","subcategorySelections","providerActivities","providerActivity","providerTypes","providerType","providerModalities","providerModality","languages","prestaciones"];
  const facetPublications = includeFacets ? filtered.map(pub => ({
    id: pub.id,
    category: pub.category,
    subcategory: pub.subcategory,
    primaryGroupKey: pub.primaryGroupKey,
    languages: pub.languages,
    price: pub.price,
    currency: pub.currency,
    fields: Object.fromEntries(facetFields.flatMap((key): [string, string | string[]][] => {
      const value = pub.fields?.[key];
      return typeof value === "string" ? [[key,value]] : Array.isArray(value) ? [[key,value.filter((v: unknown)=>typeof v==="string")]] : [];
    })),
    filterOptions: (pub.filterOptions || []).map((entry: any) => ({
      filterOptionId: entry.filterOptionId,
      filterOption: { id: entry.filterOption?.id, label: entry.filterOption?.label, value: entry.filterOption?.value, groupId: entry.filterOption?.groupId, group: { taxonomyType: entry.filterOption?.group?.taxonomyType } },
    })),
  })) : undefined;
  // Select only a single real, publicly visible category shared by every result.
  // Multiple plausible categories remain available without forcing one.
  let autoCategory: string | undefined;
  if (includeFacets && intent && filtered.length && !categoryList.length && !subcategoryList.length && url.searchParams.get("autoCategory") !== "off") {
    const groupIds = new Set(publicGroups.map(g=>g.id));
    const roots = categoryTaxonomyTypes.filter(c=>!c.parentId && c.isPublicVisible !== false && c.blockId && groupIds.has(c.blockId) && ["category","categories","categoria","categorias"].includes(normalizeTaxonomyTypeKey(c.taxonomyType || "category")));
    const common = roots.filter(c=>filtered.every(pub=>publicationMatchesSelectedCategory(c.description,[],[],publicationCategoryFlexibleValues(pub))));
    if(common.length===1) autoCategory=common[0].description;
    else if(common.length>1){
      const labels = new Set([...intent.targetCategories,...intent.targetSubcategories].map(norm));
      const relevant=common.filter(c=>[...descendantsForLabel(c.description)].some(label=>labels.has(label)));
      if(relevant.length===1) autoCategory=relevant[0].description;
    }
  }
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * perPage;
  const rawItems = filtered.slice(start, start + perPage);

  const items = rawItems.map((item) => {
    if (!matchedLocations.has(String(item.id))) recordMatchedLocation(item);
    const loc = matchedLocations.get(String(item.id));
    return { ...publicPublication(item), ...(loc ? { matchedLocation: { key: loc.key, country: loc.country, city: loc.city } } : {}) };
  });

  const respond = url.searchParams.get("media") === "compact" ? publicationListResponse : NextResponse.json;
  return respond({
    ok: true,
    page: safePage,
    perPage,
    total,
    totalPages,
    ...(includeFacets ? { facetPublications, autoCategory } : {}),
    items: url.searchParams.get("view") === "sitemap" ? items.map((item) => ({ id: item.id, title: item.title, primaryGroupKey: item.primaryGroupKey, updatedAt: item.updatedAt, createdAt: item.createdAt })) : items,
  }, {
    headers: {
      "Cache-Control": isAdmin ? "private, no-store" : "no-store, must-revalidate",
      ...(smartSearchStatus !== "off" ? { "X-Smart-Search": smartSearchStatus } : {}),
    },
  });
}
