const TARGET_LANGS = ["en", "pt", "it"] as const;
const HOME_HOW_TAG = "home-how-it-works";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asTrimmedString(value: unknown): string {
  return String(value ?? "").trim();
}

function getI18nEntry(record: unknown, lang: string): string {
  if (!isRecord(record)) return "";
  return asTrimmedString(record[lang]);
}

function isHomeHowPublicationRecord(pub: Record<string, unknown>): boolean {
  return (
    asTrimmedString(pub.category).toLowerCase() === HOME_HOW_TAG ||
    asTrimmedString(pub.primaryGroupKey).toLowerCase() === HOME_HOW_TAG
  );
}

export function computePublicationAvailableLanguages(pub: Record<string, unknown>): string[] {
  const langs = new Set<string>();
  const i18nRecords = [pub.titleI18n, pub.descriptionI18n];
  for (const record of i18nRecords) {
    if (!isRecord(record)) continue;
    for (const [lang, value] of Object.entries(record)) {
      if (asTrimmedString(value)) langs.add(lang.toUpperCase());
    }
  }
  const contentLang = asTrimmedString(pub.contentLanguage);
  if (contentLang) langs.add(contentLang.toUpperCase());
  return Array.from(langs);
}

export function computePublicationMissingTranslations(
  pub: Record<string, unknown>,
  availableLanguages?: string[],
): boolean {
  const langs = availableLanguages ?? computePublicationAvailableLanguages(pub);
  if (!["EN", "PT", "IT"].every((l) => langs.includes(l))) {
    return true;
  }

  const fields = isRecord(pub.fields) ? pub.fields : {};

  // 1. Title
  const esTitle = getI18nEntry(pub.titleI18n, "es") || asTrimmedString(pub.title);
  if (esTitle) {
    for (const lang of TARGET_LANGS) {
      if (!getI18nEntry(pub.titleI18n, lang)) return true;
    }
  }

  // 2. Description
  const esDesc = getI18nEntry(pub.descriptionI18n, "es") || asTrimmedString(pub.description);
  if (esDesc) {
    for (const lang of TARGET_LANGS) {
      if (!getI18nEntry(pub.descriptionI18n, lang)) return true;
    }
  }

  // 3. Provider info
  const esProv = getI18nEntry(fields.providerInfoI18n, "es");
  if (esProv) {
    for (const lang of TARGET_LANGS) {
      if (!getI18nEntry(fields.providerInfoI18n, lang)) return true;
    }
  }

  // 4. Extra description blocks
  if (Array.isArray(fields.extraDescriptions)) {
    for (const block of fields.extraDescriptions) {
      if (!isRecord(block)) continue;
      const bTitle = getI18nEntry(block.titleI18n, "es") || asTrimmedString(block.title);
      if (bTitle) {
        for (const lang of TARGET_LANGS) {
          if (!getI18nEntry(block.titleI18n, lang)) return true;
        }
      }
      const bBody = getI18nEntry(block.bodyI18n, "es") || asTrimmedString(block.body);
      if (bBody) {
        for (const lang of TARGET_LANGS) {
          if (!getI18nEntry(block.bodyI18n, lang)) return true;
        }
      }
    }
  }

  // 5. Social links
  if (Array.isArray(fields.socialLinksDetailed)) {
    for (const link of fields.socialLinksDetailed) {
      if (!isRecord(link)) continue;
      const label = getI18nEntry(link.labelI18n, "es") || asTrimmedString(link.label);
      if (label) {
        for (const lang of TARGET_LANGS) {
          if (!getI18nEntry(link.labelI18n, lang)) return true;
        }
      }
    }
  }

  // 6. Category
  const esCat = getI18nEntry(pub.categoryI18n, "es") || asTrimmedString(pub.category);
  if (esCat) {
    for (const lang of TARGET_LANGS) {
      if (!getI18nEntry(pub.categoryI18n, lang)) return true;
    }
  }

  // 7. Subcategory
  const esSub = getI18nEntry(pub.subcategoryI18n, "es") || asTrimmedString(pub.subcategory);
  if (esSub) {
    for (const lang of TARGET_LANGS) {
      if (!getI18nEntry(pub.subcategoryI18n, lang)) return true;
    }
  }

  return false;
}

const COMPACT_SCALAR_FIELD_KEYS = [
  "isPaid",
  "billingType",
  "publicationPlan",
  "requestedPlan",
  "planType",
  "planDurationDays",
  "durationDays",
  "featured",
  "partner",
  "partnerStatus",
  "needsAdminReview",
  "adminReviewReason",
  "adminReviewResolvedAt",
  "providerEmail",
  "publisherEmail",
  "email",
  "contactEmail",
  "portalOwnerEmail",
  "ownerEmail",
  "sourceServiceId",
  "category",
  "subcategory",
  "views",
  "visitCount",
  "visits",
  "leads",
  "leadCount",
  "contractCount",
  "favorites",
  "favoriteCount",
  "shares",
  "shareCount",
  "sharedCount",
] as const;

function buildCompactAdminFields(rawFields: unknown): Record<string, unknown> {
  if (!isRecord(rawFields)) return {};
  const compact: Record<string, unknown> = {};

  for (const key of COMPACT_SCALAR_FIELD_KEYS) {
    const val = rawFields[key];
    if (val !== undefined && val !== null && val !== "") {
      compact[key] = val;
    }
  }

  if (isRecord(rawFields.provider) && asTrimmedString(rawFields.provider.email)) {
    compact.provider = { email: asTrimmedString(rawFields.provider.email) };
  }
  if (isRecord(rawFields.oferente) && asTrimmedString(rawFields.oferente.email)) {
    compact.oferente = { email: asTrimmedString(rawFields.oferente.email) };
  }

  if (isRecord(rawFields.analytics)) {
    compact.analytics = rawFields.analytics;
  }

  if (Array.isArray(rawFields.destinationCountries)) {
    const countries = rawFields.destinationCountries
      .map((entry) => asTrimmedString(entry))
      .filter(Boolean);
    if (countries.length) compact.destinationCountries = countries;
  }

  if (Array.isArray(rawFields.travelDestinations)) {
    const travelDestinations = rawFields.travelDestinations
      .map((entry) => (isRecord(entry) ? asTrimmedString(entry.country) : ""))
      .filter(Boolean)
      .map((country) => ({ country }));
    if (travelDestinations.length) compact.travelDestinations = travelDestinations;
  }

  if (Array.isArray(rawFields.headquarterLocations)) {
    const headquarterLocations = rawFields.headquarterLocations
      .map((entry) => (isRecord(entry) ? asTrimmedString(entry.country) : ""))
      .filter(Boolean)
      .map((country) => ({ country }));
    if (headquarterLocations.length) compact.headquarterLocations = headquarterLocations;
  }

  return compact;
}

export function toAdminPublicationSummary<T extends Record<string, unknown>>(pub: T): Record<string, unknown> {
  // Keep the single "home-how-it-works" configuration record intact so the "Cómo funciona" tab works directly.
  if (isHomeHowPublicationRecord(pub)) {
    return {
      ...pub,
      adminListSummary: false,
    };
  }

  const availableLanguages = computePublicationAvailableLanguages(pub);
  const missingTranslations = computePublicationMissingTranslations(pub, availableLanguages);

  const compactFilterOptions = Array.isArray(pub.filterOptions)
    ? pub.filterOptions.map((entry: unknown) => {
        if (!isRecord(entry)) return entry;
        const fo = isRecord(entry.filterOption) ? entry.filterOption : null;
        return {
          filterOptionId: entry.filterOptionId,
          filterOption: fo
            ? {
                label: fo.label,
                value: fo.value,
              }
            : null,
        };
      })
    : [];

  return {
    id: pub.id,
    ...(pub.codeNumber !== undefined ? { codeNumber: pub.codeNumber } : {}),
    createdAt: pub.createdAt,
    updatedAt: pub.updatedAt,
    status: pub.status,
    featured: pub.featured,
    title: pub.title,
    titleI18n: pub.titleI18n ?? null,
    description: "",
    descriptionI18n: null,
    primaryGroupKey: pub.primaryGroupKey ?? null,
    contentLanguage: pub.contentLanguage ?? null,
    publisherName: pub.publisherName ?? null,
    category: pub.category ?? null,
    categoryI18n: pub.categoryI18n ?? null,
    subcategory: pub.subcategory ?? null,
    subcategoryI18n: pub.subcategoryI18n ?? null,
    country: pub.country ?? null,
    headquarterCountry: pub.headquarterCountry ?? null,
    city: pub.city ?? null,
    currency: pub.currency ?? null,
    price: pub.price ?? null,
    languages: pub.languages ?? null,
    expiration: pub.expiration ?? null,
    images: null,
    website: null,
    socialLinks: null,
    fields: buildCompactAdminFields(pub.fields),
    filterOptions: compactFilterOptions,
    ...(Array.isArray(pub.payments) ? { payments: pub.payments } : {}),
    adminListSummary: true,
    availableLanguages,
    missingTranslations,
  };
}

