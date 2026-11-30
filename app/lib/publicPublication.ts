// Explicit allowlist of public top-level Publication attributes plus deep stripping
// of operational/contact keys inside JSON fields so new private columns are never leaked.
const PUBLIC_TOP_LEVEL_KEYS = new Set([
  "id",
  "codeNumber",
  "createdAt",
  "updatedAt",
  "status",
  "featured",
  "title",
  "titleI18n",
  "description",
  "descriptionI18n",
  "primaryGroupKey",
  "contentLanguage",
  "publisherName",
  "category",
  "categoryI18n",
  "subcategory",
  "subcategoryI18n",
  "country",
  "headquarterCountry",
  "city",
  "location",
  "userType",
  "subUserType",
  "serviceType",
  "userRol",
  "activity",
  "currency",
  "price",
  "languages",
  "fields",
  "images",
  "website",
  "socialLinks",
  "expiration",
  "filterOptions",
]);

const privateKeys = new Set([
  "providerEmail",
  "contactEmail",
  "privatePhone",
  "providerPhone",
  "analytics",
  "needsAdminReview",
  "adminReviewReason",
  "adminReviewResolvedAt",
  "internalNotes",
  "adminNotes",
  "reviewerNotes",
  "submittedByEmail",
  "billingEmail",
  "paymentIntentId",
  "dlocalPaymentId",
  "dlocalOrderId",
  "stripeCustomerId",
  "mfaSecret",
  "accessToken",
  "otpCode",
  "payments",
  "aiScraperMeta",
  "customTitlePrompt",
  "customDescPrompt",
  "customDescriptionPrompt",
  "scrapedTextContent",
  "scrapedHeadings",
  "scrapedParagraphs",
  "prompt",
]);

function cleanNested(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanNested);
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !privateKeys.has(key))
      .map(([key, val]) => [key, cleanNested(val)]),
  );
}

export function publicPublication<T>(item: T): T {
  if (!item || typeof item !== "object" || Array.isArray(item) || item instanceof Date) {
    return item;
  }
  const entries = Object.entries(item as Record<string, unknown>)
    .filter(([key]) => PUBLIC_TOP_LEVEL_KEYS.has(key) && !privateKeys.has(key))
    .map(([key, val]) => [key, cleanNested(val)]);
  return Object.fromEntries(entries) as T;
}

export function isPublicPublication(item: { status: string; expiration?: Date | string | null }) {
  return item.status === "active" && (!item.expiration || new Date(item.expiration).getTime() >= Date.now());
}
