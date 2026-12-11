import { readProviderFormSettings } from "@/app/lib/providerFormSettings";
import { configuredQuestions } from "@/app/lib/providerFormConfig";
import { providerLinksAreSafe, normalizeProviderLink } from "@/app/lib/providerLinks";
import { ensureMailDelivery, queueReceipt, deliverReceipt } from "@/app/api/_lib/mailDelivery";
import { isVerifiedPartner, setCheckoutAccess, verifiedPortalEmail, verifySubmissionChallengeDetailed } from "@/app/api/_lib/checkoutAccess";
import { resolveFeaturedPlanPriceByCountry, normalizeFeaturedPricingOption, matchesFeaturedQuote } from "@/app/api/_lib/featuredPlanPricing";
import { bindPromoReservation, ensurePromoRedemptionsTable, reservePromoRedemption, type PromoCodeRecord } from "@/app/api/_lib/promoCodes";
import { ensureTravelServicePaymentsTable } from "@/app/api/_lib/travelServiceBilling";
import { rateLimitShared, rateLimitSharedGlobal, isValidEmail as validSubmissionEmail } from "@/app/api/_lib/security";
import { prisma } from '@/app/lib/prisma'
import { NextResponse } from 'next/server'
import { sendNeedsInfoEmail, sendPublicationChangeStatusEmail, sendRejectedEmail, sendTravelServiceStatusEmail } from '@/app/api/_lib/adminMail';
import { getTravelServiceHistorySourceById, upsertDashboardServiceHistory } from '@/app/api/_lib/dashboardHistory';
import { checkPromoCodeValidity, normalizePromoCode } from '@/app/api/_lib/promoCodes';
import { createProviderPortalMagicLink, createProviderPortalResumeMagicLink, getFrontendBaseUrl, getProviderPortalProfileName } from '@/app/api/_lib/providerPortal';
import { createCompletedTravelServicePayment, getLatestTravelServicePaymentByServiceId } from '@/app/api/_lib/travelServiceBilling';
import { normalizeProviderPaymentStatusForService } from '@/app/api/_lib/travelServicePaymentFlow';
import { ensureSameOriginRequest } from '@/app/api/_lib/auth';
import { requireAdmin } from '@/app/api/_lib/guard';
import { rateLimit } from '@/app/api/_lib/security';

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function syncTravelServiceHistorySafely(input: Parameters<typeof upsertDashboardServiceHistory>[0]) {
  try {
    await upsertDashboardServiceHistory(input);
  } catch (error) {
    console.error("[travel-services] No se pudo sincronizar el historial del dashboard", input.sourceId, error);
  }
}

type ServiceSchema = {
  typeCol: 'typeForm' | 'taxonomyType';
  statusCol: 'whatStop' | 'status';
  searchingCol: 'whatSearching' | 'whatSearching';
  categoryIsJson: boolean;
  typeProfileIsJson: boolean;
};

async function detectServiceSchema(): Promise<ServiceSchema> {
  try {
    const cols = await prisma.$queryRaw<Array<{ column_name: string; udt_name: string }>>`
      SELECT column_name, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'travel_services'
    `;
    const names = new Set(cols.map((c) => String(c.column_name)));
    const byName = new Map(cols.map((c) => [String(c.column_name), String(c.udt_name).toLowerCase()]));
    const categoryUdt = byName.get("category") ?? "";
    const typeProfileUdt = byName.get("typeProfile") ?? "";
    return {
      typeCol: names.has('typeForm') ? 'typeForm' : 'taxonomyType',
      statusCol: names.has('whatStop') ? 'whatStop' : 'status',
      searchingCol: 'whatSearching',
      categoryIsJson: categoryUdt === "json" || categoryUdt === "jsonb",
      typeProfileIsJson: typeProfileUdt === "json" || typeProfileUdt === "jsonb",
    };
  } catch {
    return { typeCol: 'typeForm', statusCol: 'whatStop', searchingCol: 'whatSearching', categoryIsJson: false, typeProfileIsJson: false };
  }
}

const q = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

function parseExtraData(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function shouldExposeInAdmin(extra: Record<string, unknown>) {
  const adminArchived = extra.adminArchived === true || String(extra.adminArchivedAt ?? "").trim() !== "";
  if (adminArchived) return false;
  if (String(extra.requestKind ?? "").trim().toLowerCase() === "edit_publication") return true; // Existing publication edits do not require another payment.
  const plan = String(extra.publicationPlan ?? "basic_free").trim().toLowerCase();
  if (plan !== "featured" && plan !== "monthly") return true;
  const paymentStatus = String(extra.paymentStatus ?? "").trim().toLowerCase();
  if (paymentStatus === "paid") return true;
  return false;
}

function addUtcDays(base: Date, days: number) {
  const next = new Date(base);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addUtcCalendarMonth(base: Date) {
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();
  const hour = base.getUTCHours();
  const minute = base.getUTCMinutes();
  const second = base.getUTCSeconds();
  const millisecond = base.getUTCMilliseconds();
  const lastDayOfTargetMonth = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  const targetDay = Math.min(day, lastDayOfTargetMonth);
  return new Date(Date.UTC(year, month + 1, targetDay, hour, minute, second, millisecond));
}

function approvalExpiryForPlan(plan: string, base: Date, durationDays = 120) {
  if (plan === "monthly") return addUtcCalendarMonth(base);
  if (plan === "featured") return addUtcDays(base, Math.max(1, Math.round(Number(durationDays || 120))));
  return addUtcDays(base, 60);
}

function normalizePersistedTravelServiceStatus(value: string) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (normalized === "rechazado") return "rejected";
  if (normalized === "falta info") return "needs_info";
  return normalized;
}

function normalizeLocaleForMail(value: unknown): "es" | "en" | "pt" | "it" {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw.startsWith("en")) return "en";
  if (raw.startsWith("pt")) return "pt";
  if (raw.startsWith("it")) return "it";
  return "es";
}

function normalizeEmail(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? "").trim());
}

function resolvePortalOwnerEmail(extra: Record<string, unknown>, fallbackEmail: unknown) {
  const portalOwnerEmail = normalizeEmail(extra.portalOwnerEmail);
  if (extra.submittedViaPortal === true && isValidEmail(portalOwnerEmail)) return portalOwnerEmail;
  const fallback = normalizeEmail(fallbackEmail);
  return isValidEmail(fallback) ? fallback : String(fallbackEmail ?? "").trim();
}

function resolveProviderLocale(extra: Record<string, unknown>) {
  const candidates = [
    extra.locale,
    extra.portalLocale,
    extra.language,
    extra.profileLocale,
    Array.isArray(extra.languages) ? extra.languages[0] : null,
  ];
  for (const candidate of candidates) {
    const normalized = normalizeLocaleForMail(candidate);
    if (normalized) return normalized;
  }
  return "es" as const;
}

function isConfirmedPaymentStatus(value: unknown) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return ["paid", "approved", "completed"].includes(normalized);
}

function shouldSendStatusEmail(params: {
  previousStatus: string;
  nextStatus: string;
  previousReason: string;
  nextReason: string;
}) {
  if (!["aprobado", "approved", "accepted", "needs_info", "rejected"].includes(params.nextStatus)) return false;
  const previousStatus = String(params.previousStatus ?? "").trim().toLowerCase();
  const nextStatus = String(params.nextStatus ?? "").trim().toLowerCase();
  const previousReason = String(params.previousReason ?? "").trim();
  const nextReason = String(params.nextReason ?? "").trim();
  if (previousStatus === nextStatus && previousReason === nextReason) return false;
  return true;
}

function text(value: unknown, max = 1000) {
  return String(value ?? "").trim().slice(0, max);
}

function arrayOfText(value: unknown, maxItems = 40, maxLen = 140) {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => text(entry, maxLen)).filter(Boolean).slice(0, maxItems);
}

function arrayOfObjects(value: unknown, maxItems = 20) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry)).slice(0, maxItems);
}

function normalizePublicationPlan(value: unknown, featured = false): "basic_free" | "featured" | "monthly" {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "monthly" || raw === "featured_monthly") return "monthly";
  if (raw === "featured" || raw === "featured_120d") return "featured";
  return featured ? "featured" : "basic_free";
}

function isPublicationLinkedReviewRequest(extra: Record<string, unknown>) {
  const requestKind = String(extra.requestKind ?? "").trim().toLowerCase();
  const hasSource = Boolean(text(extra.sourcePublicationId, 120) || text(extra.sourceServiceId, 120));
  return hasSource && (
    requestKind === "edit_publication" ||
    requestKind === "upgrade_featured_120d" ||
    requestKind === "upgrade_featured_monthly" ||
    requestKind === "downgrade_free"
  );
}

function isPublicationLinkedRenewalRequest(extra: Record<string, unknown>) {
  const requestKind = String(extra.requestKind ?? "").trim().toLowerCase();
  const hasSource = Boolean(text(extra.sourcePublicationId, 120) || text(extra.sourceServiceId, 120));
  return hasSource && (
    requestKind === "renew_free" ||
    requestKind === "renew_featured_120d" ||
    requestKind === "renew_featured_monthly"
  );
}

function requestPlanFromExtra(extra: Record<string, unknown>, fallbackFeatured = false): "basic_free" | "featured" | "monthly" {
  return normalizePublicationPlan(
    extra.requestedPlan ?? extra.publicationPlan ?? extra.planType,
    fallbackFeatured,
  );
}

function textSection(title: string, value: unknown) {
  const content = Array.isArray(value)
    ? value.map((entry) => text(entry, 500)).filter(Boolean).join("\n")
    : text(value, 700);
  return content ? `${title}\n${content}` : "";
}

function buildPublicationDescriptionFromExtra(extra: Record<string, unknown>) {
  return text(extra.contanos ?? extra.description, 4000);
}

function socialLinksRecordFromDetailed(links: Array<{ kind: string; url: string }>) {
  return links.reduce<Record<string, string>>((acc, entry) => {
    const kind = text(entry.kind, 40) || "web";
    const url = text(entry.url, 700);
    if (kind && url && !acc[kind]) acc[kind] = url;
    return acc;
  }, {});
}

async function findSourcePublicationForProvider(extra: Record<string, unknown>, ownerEmail: string) {
  const sourcePublicationId = text(extra.sourcePublicationId, 120);
  const sourceServiceId = text(extra.sourceServiceId, 120);
  const owner = normalizeEmail(ownerEmail);

  if (sourcePublicationId) {
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `
        SELECT id, title, "titleI18n", featured, fields, "descriptionI18n", images, expiration
        FROM publications
        WHERE id = $1
        LIMIT 1
      `,
      sourcePublicationId,
    );
    if (rows[0]) return rows[0];
  }

  if (!sourceServiceId) return null;
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `
      SELECT id, title, "titleI18n", featured, fields, "descriptionI18n", images, expiration
      FROM publications
      WHERE COALESCE(fields->>'sourceServiceId', '') = $1
        AND LOWER(COALESCE(fields->>'providerEmail', fields->>'portalOwnerEmail', fields->>'ownerEmail', '')) = $2
      ORDER BY "updatedAt" DESC NULLS LAST, "createdAt" DESC NULLS LAST
      LIMIT 1
    `,
    sourceServiceId,
    owner,
  );
  return rows[0] ?? null;
}

async function applyPublicationRenewalRequest(extra: Record<string, unknown>, serviceId: string, ownerEmail: string) {
  const publication = await findSourcePublicationForProvider(extra, ownerEmail);
  if (!publication) throw new Error("source publication not found");
  const sourcePublicationId = text(publication.id, 120);
  extra.sourcePublicationId = sourcePublicationId;

  const currentFields = publication.fields && typeof publication.fields === "object"
    ? publication.fields as Record<string, unknown>
    : parseExtraData(publication.fields);
  const currentOwner = normalizeEmail(currentFields.providerEmail);
  if (!currentOwner || currentOwner !== normalizeEmail(ownerEmail)) {
    throw new Error("source publication owner mismatch");
  }

  const requestKind = String(extra.requestKind ?? "").trim().toLowerCase();
  const planType = requestKind === "renew_featured_monthly"
    ? "monthly"
    : requestKind === "renew_featured_120d"
      ? "featured"
      : "basic_free";
  const now = new Date();
  const existingExp = publication.expiration ? new Date(String(publication.expiration)) : null;
  const isSamePlan = (planType === "featured" && Boolean(publication.featured)) || (planType === "basic_free" && !Boolean(publication.featured));
  const renewalBase = isSamePlan && existingExp && !Number.isNaN(existingExp.getTime()) && existingExp.getTime() > now.getTime()
    ? existingExp
    : now;
  const nextExpiration = approvalExpiryForPlan(planType, renewalBase, Number(extra.planDurationDays ?? 120)).toISOString();
  extra.expirationAt = nextExpiration;
  const nowIso = now.toISOString();
  const patch = {
    lastRenewalRequestId: serviceId,
    lastRenewedAt: nowIso,
    renewalRequestKind: requestKind,
    needsAdminReview: false,
    adminReviewReason: null,
    adminReviewResolvedAt: nowIso,
    requestedPlan: planType === "monthly" ? "featured_monthly" : planType === "featured" ? "featured_120d" : "basic_free",
    publicationPlan: planType,
    planType,
    expirationAt: nextExpiration,
  };

  await prisma.$executeRawUnsafe(
    `
      UPDATE publications
      SET
        status = 'active',
        featured = $2::boolean,
        expiration = $3::timestamp,
        fields = COALESCE(fields, '{}'::jsonb) || $4::jsonb,
        ${q("updatedAt")} = NOW()
      WHERE id = $1
    `,
    sourcePublicationId,
    planType === "featured" || planType === "monthly",
    nextExpiration,
    JSON.stringify(patch),
  );

  return {
    applied: true,
    publicationTitle: text(publication.title, 220),
    publicationUrl: `${getFrontendBaseUrl()}/publicacion/${encodeURIComponent(sourcePublicationId)}`,
  };
}

async function applyPublicationChangeRequest(extra: Record<string, unknown>, serviceId: string, ownerEmail: string) {
  const publication = await findSourcePublicationForProvider(extra, ownerEmail);
  if (!publication) throw new Error("source publication not found");
  const sourcePublicationId = text(publication.id, 120);
  extra.sourcePublicationId = sourcePublicationId;

  const currentFields = publication.fields && typeof publication.fields === "object"
    ? publication.fields as Record<string, unknown>
    : parseExtraData(publication.fields);
  const currentOwner = normalizeEmail(currentFields.providerEmail);
  if (!currentOwner || currentOwner !== normalizeEmail(ownerEmail)) {
    throw new Error("source publication owner mismatch");
  }

  const requestKind = String(extra.requestKind ?? "").trim().toLowerCase();
  const isUpgradeRequest = requestKind === "upgrade_featured_120d" || requestKind === "upgrade_featured_monthly";
  const isRenewalRequest = requestKind === "renew_featured_120d" || requestKind === "renew_featured_monthly" || requestKind === "renew_free";
  const planType = (requestKind === "downgrade_free" || requestKind === "renew_free")
    ? "basic_free"
    : (isUpgradeRequest || isRenewalRequest)
      ? requestPlanFromExtra(extra, true)
      : normalizePublicationPlan(
          currentFields.publicationPlan ?? currentFields.requestedPlan ?? currentFields.planType,
          Boolean(publication.featured),
        );
  const category = arrayOfText(extra.category, 12);
  const typeProfile = arrayOfText(extra.typeProfile, 12);
  const languages = arrayOfText(extra.languages, 20);
  const socialLinksDetailed = arrayOfObjects(extra.socialLinksDetailed, 12).map((entry) => {
    const item = entry as Record<string, unknown>;
    return {
      kind: text(item.kind, 40) || "web",
      label: text(item.label, 80),
      url: text(item.url, 700),
    };
  }).filter((entry) => entry.url);
  const priceByCurrency = arrayOfObjects(extra.priceByCurrency, 8).map((entry) => {
    const item = entry as Record<string, unknown>;
    return {
      currency: text(item.currency, 12).toUpperCase(),
      amount: text(item.amount, 60),
    };
  }).filter((entry) => entry.currency || entry.amount);
  const venues = arrayOfObjects(extra.venues, 8);
  const description = buildPublicationDescriptionFromExtra(extra) || text(extra.contanos ?? extra.description, 500);
  const socialLinksRecord = socialLinksRecordFromDetailed(socialLinksDetailed);
  const locale = normalizeLocaleForMail(extra.locale);
  const nowIso = new Date().toISOString();
  const nextExpiration = (isUpgradeRequest || isRenewalRequest || requestKind === "downgrade_free")
    ? approvalExpiryForPlan(planType, new Date(), Number(extra.planDurationDays ?? (requestKind === "downgrade_free" ? 60 : 120))).toISOString()
    : "";
  let resolvedProviderLogo = text(extra.providerLogo, 1000000) || text(currentFields.providerLogo, 1000000) || null;
  let resolvedProviderLogoAsset = (extra.providerLogoAsset && typeof extra.providerLogoAsset === "object" ? extra.providerLogoAsset : null)
    || currentFields.providerLogoAsset
    || null;

  const extraImageAssets = arrayOfObjects(extra.imageAssets, 5);
  let resolvedImageAssets = extraImageAssets.length
    ? extraImageAssets
    : (arrayOfObjects(currentFields.imageAssets, 5) || []);

  let resolvedIncluded = text(extra.included, 500) || text(currentFields.included, 500) || null;
  let resolvedNotIncluded = text(extra.notIncluded, 500) || text(currentFields.notIncluded, 500) || null;

  const extraDescriptionsList: Array<Record<string, unknown>> = [];
  if (resolvedIncluded) {
    extraDescriptionsList.push({
      title: "Incluye",
      body: resolvedIncluded,
      titleI18n: { [locale]: "Incluye", es: "Incluye" },
      bodyI18n: { [locale]: resolvedIncluded, es: resolvedIncluded },
      visibleInCard: false,
    });
  }
  if (resolvedNotIncluded) {
    extraDescriptionsList.push({
      title: "No incluye",
      body: resolvedNotIncluded,
      titleI18n: { [locale]: "No incluye", es: "No incluye" },
      bodyI18n: { [locale]: resolvedNotIncluded, es: resolvedNotIncluded },
      visibleInCard: false,
    });
  }
  const existingExtras = (arrayOfObjects(currentFields.extraDescriptions, 40) || [])
    .filter((entry) => {
      const title = String(entry.title ?? "").trim().toLowerCase();
      return title !== "incluye" && title !== "no incluye";
    });
  const extraProviderBlocks = [{key:"travelOrientation",titles:{es:"Orientación para tu viaje",en:"Travel guidance",pt:"Orientação para sua viagem",it:"Orientamento per il tuo viaggio"}},{key:"requirements",titles:{es:"Requisitos",en:"Requirements",pt:"Requisitos",it:"Requisiti"}},{key:"availability",titles:{es:"Disponibilidad y duración",en:"Availability and duration",pt:"Disponibilidade e duração",it:"Disponibilità e durata"}}] as const;
  const safePlain=(value:unknown)=>text(value,500).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  let resolvedExtraDescriptions = [...existingExtras.filter(entry=>!extraProviderBlocks.some(block=>entry.providerFieldKey===block.key && extra[block.key]!==undefined)), ...extraDescriptionsList];
  for(const block of extraProviderBlocks){const content=safePlain(extra[block.key]);if(content)resolvedExtraDescriptions.push({providerFieldKey:block.key,title:block.titles[locale as keyof typeof block.titles]||block.titles.es,titleI18n:block.titles,body:content,bodyI18n:{[locale]:content},visibleInCard:false});}

  if (requestKind === "downgrade_free") {
    resolvedImageAssets = [];
    resolvedProviderLogo = null;
    resolvedProviderLogoAsset = null;
    resolvedIncluded = null;
    resolvedNotIncluded = null;
    resolvedExtraDescriptions = [];
  }

  const basePatch: Record<string, unknown> = {
    lastChangeRequestId: serviceId,
    lastChangeApprovedAt: nowIso,
    lastChangeLocale: locale,
    needsAdminReview: true,
    adminReviewReason: isUpgradeRequest
      ? "upgrade_approved_review_before_publish"
      : isRenewalRequest
        ? "renewal_approved_review_before_publish"
        : "change_approved_review_before_publish",
    lastAdminReviewRequestId: serviceId,
    lastAdminReviewApprovedAt: nowIso,
    lastUpgradeRequestId: isUpgradeRequest ? serviceId : currentFields.lastUpgradeRequestId ?? null,
    lastUpgradeApprovedAt: isUpgradeRequest ? nowIso : currentFields.lastUpgradeApprovedAt ?? null,
    lastRenewalRequestId: isRenewalRequest ? serviceId : currentFields.lastRenewalRequestId ?? null,
    lastRenewalApprovedAt: isRenewalRequest ? nowIso : currentFields.lastRenewalApprovedAt ?? null,
    requestedPlan: planType === "monthly" ? "featured_monthly" : planType === "featured" ? "featured_120d" : "basic_free",
    publicationPlan: planType,
    planType,
    publisherName: text(extra.name, 160) || currentFields.publisherName || null,
    categorySelections: Array.from(new Set([...category,...arrayOfText(extra.filterSelections,20)])),
    subcategorySelections: category.slice(1),
    typeProfile,
    providerTypes: typeProfile,
    isOfrezco: extra.isOfrezco === true,
    isIntermediario: extra.isIntermediario === true,
    travelDestinations: text(extra.destinationCountry ?? extra.country, 120)
      ? [{ country: text(extra.destinationCountry ?? extra.country, 120), city: text(extra.destinationCity ?? extra.city, 120), mapUrl:normalizeProviderLink(extra.destinationMapUrl,"map")||"" }]
      : [],
    headquarterLocations: venues.length ? venues : [{
      country: text(extra.headquarterCountry, 120),
      city: text(extra.headquarterCity, 120),
      mapUrl: text(extra.headquarterMapUrl, 700),
    }].filter((entry) => entry.country || entry.city || entry.mapUrl),
    receivingCountriesMode: ["only","except"].includes(text(extra.receivingCountriesMode,20)) ? text(extra.receivingCountriesMode,20) : "all",
    providerActivities: extra.activity===undefined?currentFields.providerActivities:arrayOfText(extra.activity,12),
    providerModalities: extra.modality===undefined?currentFields.providerModalities:arrayOfText(extra.modality,12),
    prestaciones: extra.prestaciones===undefined?currentFields.prestaciones:arrayOfText(extra.prestaciones,12),
    providerStartYear: text(extra.providerStartYear,4)||currentFields.providerStartYear||null,
    providerInfo: safePlain(extra.providerDescription)||currentFields.providerInfo||null,
    ...(text(extra.providerDescription,500)?{providerInfoI18n:{...(currentFields.providerInfoI18n&&typeof currentFields.providerInfoI18n==="object"?currentFields.providerInfoI18n:{}),[locale]:safePlain(extra.providerDescription)}}:{}),
    ...(extra.requirements!==undefined?{requirements:text(extra.requirements,500)}:{}),
    ...(extra.availability!==undefined?{availability:text(extra.availability,500)}:{}),
    ...(extra.startDate!==undefined?{startDate:text(extra.startDate,10)}:{}),
    ...(extra.keyCountries!==undefined?{keyCountries:arrayOfText(extra.keyCountries,20)}:{}),
    ...(extra.travelOrientation!==undefined?{travelOrientation:text(extra.travelOrientation,500)}:{}),
    ...(extra.conditionalAnswers!==undefined?{conditionalAnswers:extra.conditionalAnswers,conditionalDetails:extra.conditionalDetails}:{}),
    receivingCountries: arrayOfText(extra.receivingCountries, 80),
    priceByCurrency,
    priceNegotiable: extra.priceNegotiable === true,
    pricePeriod: text(extra.pricePeriod,40),
    socialLinksDetailed,
    socialLinks: socialLinksRecord,
    extraDescriptions: resolvedExtraDescriptions,
    lastAppliedProviderRequest: {
      id: serviceId,
      requestKind,
      appliedAt: nowIso,
      planType,
      description,
      included: resolvedIncluded,
      notIncluded: resolvedNotIncluded,
      socialLinksDetailed,
      priceByCurrency,
      images: arrayOfText(extra.images, 5, 1000000),
      imageAssets: resolvedImageAssets,
      providerLogo: resolvedProviderLogo,
      providerLogoAsset: resolvedProviderLogoAsset,
      languages,
    },
  };

  basePatch.providerLogo = resolvedProviderLogo;
  basePatch.providerLogoAsset = resolvedProviderLogoAsset;
  basePatch.imageAssets = resolvedImageAssets;
  basePatch.included = resolvedIncluded;
  basePatch.notIncluded = resolvedNotIncluded;

  const currentI18n = publication.descriptionI18n && typeof publication.descriptionI18n === "object"
    ? publication.descriptionI18n as Record<string, unknown>
    : parseExtraData(publication.descriptionI18n);
  const descriptionI18nPatch = description
    ? {
        ...currentI18n,
        [locale]: description,
        es: locale === "es" || !currentI18n.es ? description : currentI18n.es,
      }
    : currentI18n;
  
  let images = requestKind === "downgrade_free" ? [] : arrayOfText(extra.images, 5, 1000000);
  if (requestKind !== "downgrade_free" && images.length === 0) {
    images = Array.isArray(publication.images) ? publication.images : [];
  }

  const publicationTitleVal = text(extra.publicationTitle, 220);
  const currentTitleI18n = publication.titleI18n && typeof publication.titleI18n === "object"
    ? publication.titleI18n as Record<string, unknown>
    : parseExtraData(publication.titleI18n);
  const titleI18nPatch = publicationTitleVal
    ? {
        ...currentTitleI18n,
        [locale]: publicationTitleVal,
        es: locale === "es" || !currentTitleI18n.es ? publicationTitleVal : currentTitleI18n.es,
      }
    : currentTitleI18n;

  await prisma.$executeRawUnsafe(
    `
      UPDATE publications
      SET
        status = 'draft',
        featured = $17::boolean,
        expiration = COALESCE($18::timestamp, expiration),
        description = COALESCE(NULLIF($2, ''), description),
        "descriptionI18n" = $3::jsonb,
        category = COALESCE(NULLIF($4, ''), category),
        subcategory = COALESCE(NULLIF($5, ''), subcategory),
        "publisherName" = COALESCE(NULLIF($6, ''), "publisherName"),
        country = COALESCE(NULLIF($7, ''), country),
        "headquarterCountry" = COALESCE(NULLIF($8, ''), "headquarterCountry"),
        city = COALESCE(NULLIF($9, ''), city),
        price = COALESCE(NULLIF($10, ''), price),
        currency = COALESCE(NULLIF($11, ''), currency),
        languages = CASE WHEN $12::jsonb = '[]'::jsonb THEN languages ELSE $12::jsonb END,
        images = CASE WHEN $13::jsonb = '[]'::jsonb THEN images ELSE $13::jsonb END,
        website = COALESCE(NULLIF($14, ''), website),
        "socialLinks" = CASE WHEN $15::jsonb = '[]'::jsonb THEN "socialLinks" ELSE $15::jsonb END,
        title = COALESCE(NULLIF($19, ''), title),
        "titleI18n" = $20::jsonb,
        fields = COALESCE(fields, '{}'::jsonb) || $16::jsonb,
        ${q("updatedAt")} = NOW()
      WHERE id = $1
    `,
    sourcePublicationId,
    description,
    JSON.stringify(descriptionI18nPatch),
    String(category[0] ?? ""),
    String(category[1] ?? ""),
    text(extra.name, 160),
    text(extra.destinationCountry ?? extra.country, 120),
    text(extra.headquarterCountry, 120),
    text(extra.destinationCity ?? extra.city, 120),
    text(extra.price, 60),
    text(extra.currency, 12).toUpperCase(),
    JSON.stringify(languages),
    JSON.stringify(images),
    text(extra.website, 700),
    JSON.stringify(Object.keys(socialLinksRecord).length ? socialLinksRecord : []),
    JSON.stringify(basePatch),
    planType === "featured" || planType === "monthly",
    nextExpiration || null,
    publicationTitleVal,
    JSON.stringify(titleI18nPatch),
  );

  return {
    applied: true,
    publicationTitle: text(publication.title, 220),
    publicationUrl: `${getFrontendBaseUrl()}/publicacion/${encodeURIComponent(sourcePublicationId)}`,
  };
}

export async function GET() {
  try {
    const guard = await requireAdmin();
    if (guard.error) return guard.error;

    const schema = await detectServiceSchema();

    // Reconcile only rows that already have a confirmed paid payment record or an atomically counted free promo.
    // Never grant free status from unverified promo codes or client-supplied metadata.
    try {
      const stuckRows = await prisma.$queryRawUnsafe<Array<{ id: string; whatSearching: string | null; email: string | null }>>(`
        SELECT ts.id, ts.${q(schema.searchingCol)} as "whatSearching", ts.email
        FROM ${q('travel_services')} ts
        WHERE LOWER(COALESCE(ts.${q(schema.statusCol)}, '')) = 'pendiente_pago'
          AND EXISTS (
            SELECT 1 FROM travel_service_payments p
            WHERE p.service_id = ts.id AND p.status = 'paid'
          )
      `);
      for (const row of stuckRows) {
        const extra = parseExtraData(row.whatSearching);
        const effectiveDuration = Math.max(1, Math.round(Number(extra.planDurationDays ?? 120)));
        const patchedExtra = {
          ...extra,
          paymentStatus: "paid",
          planDurationDays: effectiveDuration,
          statusUpdatedAt: new Date().toISOString(),
        };

        await prisma.$executeRawUnsafe(`
          UPDATE ${q('travel_services')}
          SET ${q(schema.statusCol)} = 'pendiente',
              ${q(schema.searchingCol)} = $2,
              ${q('updatedAt')} = NOW()
          WHERE id = $1
        `, row.id, JSON.stringify(patchedExtra));

        const createdHistory = await getTravelServiceHistorySourceById(row.id);
        if (createdHistory) {
          await syncTravelServiceHistorySafely({
            ...createdHistory,
            lifecycleStatus: "pendiente",
            isDeleted: false,
          });
        }
      }
    } catch (e) {
      console.error("[travel-services GET auto-heal] Error reconciling paid services:", e);
    }
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT
        id,
        ${q(schema.typeCol)} as "taxonomyType",
        category,
        ${q('typeProfile')} as "typeProfile",
        email,
        ${q('isOfrezco')} as "isOfrezco",
        ${q('isIntermediario')} as "isIntermediario",
        country,
        ${q('destinationCountry')} as "destinationCountry",
        ${q(schema.searchingCol)} as "whatSearching",
        ${q(schema.statusCol)} as "whatStop",
        contanos,
        website,
        ${q('createdAt')} as "createdAt",
        ${q('updatedAt')} as "updatedAt"
      FROM ${q('travel_services')}
      ORDER BY ${q('createdAt')} DESC
      LIMIT 300
    `);

    const items = rows.map((row) => {
      const extra = parseExtraData(row.whatSearching);
      const canonicalEmail = resolvePortalOwnerEmail(extra, row.email);
      return {
        id: String(row.id ?? ''),
        taxonomyType: String(row.taxonomyType ?? ''),
        category: extra.category ?? row.category ?? '',
        typeProfile: extra.typeProfile ?? row.typeProfile ?? '',
        email: canonicalEmail,
        submittedEmail: String(row.email ?? ''),
        name: String(extra.name ?? ''),
        phone: String(extra.phone ?? ''),
        isOfrezco: Boolean(row.isOfrezco),
        isIntermediario: Boolean(row.isIntermediario),
        country: String(row.country ?? ''),
        destinationCountry: String(row.destinationCountry ?? ''),
        headquarterCountry: String(extra.headquarterCountry ?? ''),
        headquarterCity: String(extra.headquarterCity ?? ''),
        destinationCity: String(extra.destinationCity ?? extra.city ?? ''),
        destinationMapUrl: String(extra.destinationMapUrl ?? ""),
        startDate: String(extra.startDate ?? ""),
        keyCountries: extra.keyCountries ?? [],
        travelOrientation: String(extra.travelOrientation ?? ""),
        conditionalAnswers: extra.conditionalAnswers ?? {},
        conditionalDetails: extra.conditionalDetails ?? [],
        city: String(extra.destinationCity ?? extra.city ?? ''),
        headquarterMapUrl: String(extra.headquarterMapUrl ?? ''),
        venues: extra.venues ?? [],
        whatSearching: String(row.whatSearching ?? ''),
        whatStop: String(row.whatStop ?? ''),
        contanos: String(row.contanos ?? ''),
        website: String(row.website ?? ''),
        activity: extra.activity ?? [],
        modality: extra.modality ?? [],
        languages: extra.languages ?? [],
        passports: extra.receivingCountries ?? [],
        receivingCountriesMode: String(extra.receivingCountriesMode ?? 'all'),
        images: extra.images ?? [],
        providerLogo: String(extra.providerLogo ?? ''),
        included: String(extra.included ?? ''),
        notIncluded: String(extra.notIncluded ?? ''),
        professionalLink: String(extra.professionalLink ?? ''),
        whatsappLink: String(extra.whatsappLink ?? ''),
        travelerContactLink: String(extra.travelerContactLink ?? ''),
        socialLinks: extra.socialLinks ?? [],
        socialLinksDetailed: extra.socialLinksDetailed ?? [],
        price: String(extra.price ?? ''),
        currency: String(extra.currency ?? ''),
        priceByCurrency: extra.priceByCurrency ?? [],
        priceNegotiable: Boolean(extra.priceNegotiable),
        promoCode: String(extra.promoCode ?? ''),
        publicationPlan: String(extra.publicationPlan ?? ''),
        requestKind: String(extra.requestKind ?? ''),
        previousPlan: String(extra.previousPlan ?? ''),
        requestedPlan: String(extra.requestedPlan ?? ''),
        sourceServiceId: String(extra.sourceServiceId ?? ''),
        sourcePublicationId: String(extra.sourcePublicationId ?? ''),
        planAmount: Number(extra.planAmount ?? 0),
        planCurrency: String(extra.planCurrency ?? "USD"),
        discountedPlanAmount: Number(extra.discountedPlanAmount ?? 0),
        acceptedTerms: Boolean(extra.acceptedTerms),
        createdAt: String(row.createdAt ?? ''),
        updatedAt: String(row.updatedAt ?? ''),
      };
    });

    // Find source publication IDs for downgrade_free requests
    const downgradePubIds = items
      .filter((item) => String(item.requestKind).trim().toLowerCase() === "downgrade_free")
      .map((item) => String(item.sourcePublicationId).trim())
      .filter(Boolean);

    const pubExpirationMap = new Map<string, string>();
    if (downgradePubIds.length > 0) {
      const pubs = await prisma.publication.findMany({
        where: { id: { in: downgradePubIds } },
        select: { id: true, expiration: true },
      });
      pubs.forEach((p) => {
        if (p.expiration) {
          pubExpirationMap.set(p.id, p.expiration.toISOString());
        }
      });
    }

    const filteredItems = items.filter((item) => {
      const extra = parseExtraData(item.whatSearching);
      if (String(extra.requestKind).trim().toLowerCase() === "downgrade_free") {
        const sourcePubId = String(extra.sourcePublicationId ?? "").trim();
        const expirationStr = pubExpirationMap.get(sourcePubId);
        if (expirationStr) {
          const expirationDate = new Date(expirationStr);
          if (new Date() < expirationDate) {
            return false; // Hide from admin until expired
          }
        }
      }
      return shouldExposeInAdmin(extra);
    });

    return NextResponse.json({ ok: true, items: filteredItems });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const limited = await rateLimitShared(request, "travel_service_post", 8, 60_000);
    if (limited) return limited;
    const globalLimited = await rateLimitSharedGlobal("travel_service_post_global", 150, 60_000);
    if (globalLimited) return globalLimited;
    const body = await request.json();
    if (!body || typeof body!=="object" || Array.isArray(body)) return NextResponse.json({ok:false,error:"Invalid form"},{status:400});
    if (typeof body.contanos === "string" && body.contanos.length > 4000) return NextResponse.json({ok:false,errorCode:"description_too_long",error:"La descripción supera el límite permitido."},{status:400});
    if (String(body.taxonomyType||"oferente").trim().toLowerCase()==="oferente" && !providerLinksAreSafe(body)) return NextResponse.json({ok:false,errorCode:"unsafe_provider_link",error:"Invalid public website, contact link or map URL."},{status:400});
    const id = crypto.randomUUID();
    const schema = await detectServiceSchema();
    const rawPlan = String(body.publicationPlan ?? "basic_free").trim().toLowerCase();
    if (!["basic_free", "featured"].includes(rawPlan)) return NextResponse.json({ ok: false, error: "Plan no disponible." }, { status: 400 });
    const publicationPlan: string = rawPlan;
    const requestedPromoCode = publicationPlan === "featured" ? normalizePromoCode(String(body.promoCode ?? "")) : "";
    const verifiedEmail = await verifiedPortalEmail();
    if (!verifiedEmail) {
      const challenge = await verifySubmissionChallengeDetailed(body.turnstileToken);
      if (!challenge.ok) {
        if (challenge.reason === "missing_secret") {
          return NextResponse.json(
            { ok: false, errorCode: "turnstile_not_configured", error: "El control de seguridad no está configurado en el servidor (falta TURNSTILE_SECRET_KEY)." },
            { status: 503 },
          );
        }
        return NextResponse.json(
          { ok: false, errorCode: challenge.reason, error: "No se pudo validar el control de seguridad. Actualízalo y vuelve a intentar." },
          { status: 403 },
        );
      }
    }
    const submittedViaPortal = body.submittedViaPortal === true;
    if (submittedViaPortal && !verifiedEmail) return NextResponse.json({ ok: false, error: "Inicia sesión en el portal para continuar." }, { status: 401 });
    const persistedEmail = verifiedEmail || String(body.email ?? "").trim().toLowerCase();
    if (!validSubmissionEmail(persistedEmail)) return NextResponse.json({ ok: false, error: "Correo inválido." }, { status: 400 });
    const portalOwnerEmail = verifiedEmail;
    const sourceServiceId = String(body.sourceServiceId ?? "").trim();
    const sourcePublicationId = String(body.sourcePublicationId ?? "").trim();
    const requestKind = String(body.requestKind ?? "new_publication").trim() || "new_publication";
    const isNewFreePublication = publicationPlan === "basic_free" && requestKind === "new_publication";
    const sourceMode = body.sourceMode === "manual" ? "manual" : body.sourceMode === "web" ? "web" : "";
    if (requestKind==="new_publication"&&sourceMode) {
      if(sourceMode==="manual"&&(!text(body.name,120)||!text(body.contanos,500)||!text(body.website,700)||!Array.isArray(body.images)||!body.images.some((image:unknown)=>typeof image==="string"&&image.trim())))return NextResponse.json({ok:false,errorCode:"manual_offer_incomplete",error:"La oferta sin web necesita nombre, descripción, contacto público y una foto."},{status:400});
      if(publicationPlan==="basic_free"&&((Array.isArray(body.images)&&body.images.length>1)||(Array.isArray(body.imageAssets)&&body.imageAssets.length>1)))return NextResponse.json({ok:false,errorCode:"basic_media_limit",error:"La publicación básica admite una foto."},{status:400});
    }
    if (!["new_publication", "renew_free", "renew_featured_120d", "upgrade_featured_120d", "downgrade_free", "edit_publication"].includes(requestKind)) return NextResponse.json({ ok: false, error: "Tipo de solicitud no disponible." }, { status: 400 });
    if (sourceServiceId || sourcePublicationId || requestKind !== "new_publication") {
      if (!verifiedEmail || (!sourceServiceId && !sourcePublicationId)) return NextResponse.json({ ok: false, error: "Solicitud vinculada no autorizada." }, { status: 403 });
      if (sourceServiceId) {
        const source = await prisma.travelService.findUnique({ where: { id: sourceServiceId }, select: { email: true } });
        if (!source || source.email.trim().toLowerCase() !== verifiedEmail) return NextResponse.json({ ok: false, error: "Solicitud vinculada no autorizada." }, { status: 403 });
      }
      if (sourcePublicationId) {
        const source = await prisma.publication.findUnique({ where: { id: sourcePublicationId }, select: { fields: true } });
        const fields = source?.fields && typeof source.fields === "object" && !Array.isArray(source.fields) ? source.fields as Record<string, unknown> : {};
        if (String(fields.providerEmail ?? "").trim().toLowerCase() !== verifiedEmail) return NextResponse.json({ ok: false, error: "Publicación vinculada no autorizada." }, { status: 403 });
      }
    }
    if (/monthly/i.test(requestKind)) return NextResponse.json({ ok: false, error: "Los planes mensuales no están disponibles." }, { status: 400 });
    const billingCountry = String(body.country ?? body.destinationCountry ?? "").trim();
    const pricingOption = normalizeFeaturedPricingOption(body.pricingOption);
    const rule = publicationPlan === "featured" ? await resolveFeaturedPlanPriceByCountry(billingCountry, pricingOption) : null;
    if (rule && (rule.id === "fallback" || !Number.isFinite(rule.amount) || rule.amount <= 0)) return NextResponse.json({ ok: false, error: "El destacado no tiene un precio activo para este país." }, { status: 409 });
    const planAmount = rule?.amount ?? 0;
    const planCurrency = rule?.currency ?? "USD";
    const isPartnerPromoApplicant = body.isIntermediario === true;
    const verifiedPartner = requestedPromoCode ? await isVerifiedPartner(persistedEmail) : false;
    let promoMeta: Record<string, unknown> | null = null;
    let validatedPromo: PromoCodeRecord | null = null;
    let effectivePlanDurationDays = rule?.durationDays ?? 60;
    let isFreePromo = false;

    if ((publicationPlan === "featured" || publicationPlan === "monthly") && requestedPromoCode) {
      const promoResult = await checkPromoCodeValidity(requestedPromoCode, { isPartner: verifiedPartner, email: persistedEmail });
      if (!promoResult.valid || !promoResult.promo) {
        return NextResponse.json(
          {
            ok: false,
            reason: promoResult.reason,
            errorCode: promoResult.errorCode || "promo_invalid",
            error: promoResult.error || "Codigo promocional invalido.",
          },
          { status: 400 },
        );
      }
      const promo = promoResult.promo;

      validatedPromo = promo;
      if (promo.durationDays !== null && promo.durationDays > 0) {
        effectivePlanDurationDays = promo.durationDays;
      }

      let finalAmount = 0;
      let originalAmount = planAmount > 0 ? planAmount : null;
      if (promo.customPrice !== null && promo.customPrice >= 0) {
        originalAmount = promo.customPrice;
        if (promo.discountPercent === 100 || promo.customPrice === 0) {
          finalAmount = 0;
        } else if (promo.discountPercent > 0) {
          finalAmount = Number((promo.customPrice * (1 - promo.discountPercent / 100)).toFixed(2));
        } else {
          finalAmount = promo.customPrice;
        }
      } else {
        const effectiveBase = planAmount;
        originalAmount = effectiveBase;
        if (promo.discountPercent === 100) {
          finalAmount = 0;
        } else if (promo.discountPercent > 0) {
          finalAmount = Number((effectiveBase * (1 - promo.discountPercent / 100)).toFixed(2));
        } else {
          finalAmount = effectiveBase;
        }
      }

      if (finalAmount <= 0 || promo.discountPercent === 100 || (promo.customPrice !== null && promo.customPrice === 0)) {
        isFreePromo = true;
        finalAmount = 0;
      } else {
        isFreePromo = false;
      }

      promoMeta = {
        code: promo.code,
        promoId: promo.id,
        discountPercent: promo.discountPercent,
        customPrice: promo.customPrice,
        durationDays: promo.durationDays,
        scope: promo.scope,
        originalAmount,
        finalAmount,
      };
    }

    if (rule && (!Number.isSafeInteger(effectivePlanDurationDays) || effectivePlanDurationDays < 1 || effectivePlanDurationDays > 36500)) {
      return NextResponse.json({ ok: false, error: "La duración del destacado no es válida." }, { status: 409 });
    }
    const featuredQuote = rule ? {
      amount: promoMeta ? Number(promoMeta.finalAmount) : planAmount,
      currency: planCurrency,
      durationDays: effectivePlanDurationDays,
    } : null;
    if (featuredQuote && body.featuredQuote !== undefined &&
      !matchesFeaturedQuote(body.featuredQuote, featuredQuote.amount, featuredQuote.currency, featuredQuote.durationDays)) {
      return NextResponse.json({ ok: false, errorCode: "featured_quote_changed", error: "El precio o la duración cambiaron. Volvé a elegir una opción." }, { status: 409 });
    }
    const isPaidPlanNeedingCheckout =
      (publicationPlan === "featured" || publicationPlan === "monthly") &&
      !isFreePromo;

    const initialStatus = isPaidPlanNeedingCheckout
      ? "pendiente_pago"
      : "pendiente";

    const categoryRaw = Array.isArray(body.category) ? body.category[0] ?? '' : body.category ?? '';
    const typeProfileRaw = Array.isArray(body.typeProfile) ? body.typeProfile[0] ?? '' : body.typeProfile ?? '';
    const categoryValue = schema.categoryIsJson ? JSON.stringify(categoryRaw) : String(categoryRaw);
    const typeProfileValue = schema.typeProfileIsJson ? JSON.stringify(typeProfileRaw) : String(typeProfileRaw);
    const categorySqlValue = schema.categoryIsJson ? "CAST($3 AS jsonb)" : "$3";
    const typeProfileSqlValue = schema.typeProfileIsJson ? "CAST($4 AS jsonb)" : "$4";

    const conditionalStartDates = new Set<string>();
    const conditionalAnswers:Record<string,string>=Object.create(null);
    const conditionalDetails:{question:string;category:string;label:string;value:string}[]=[];
    if(body.conditionalAnswers&&typeof body.conditionalAnswers==="object"&&!Array.isArray(body.conditionalAnswers)&&Object.keys(body.conditionalAnswers).length){
      const [cats,groups,settings]=await Promise.all([prisma.category.findMany(),prisma.filterGroup.findMany(),readProviderFormSettings()]);
      const locale=(["es","en","pt","it"].includes(body.locale)?body.locale:"es") as "es"|"en"|"pt"|"it";
      const questions=configuredQuestions(cats,groups,settings.settings,locale);
      for(const [key,raw] of Object.entries(body.conditionalAnswers).slice(0,100)){
        if(!/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/.test(key)||typeof raw!=="string")continue;
        const [question,id]=key.split(":");
        const option=questions.find(q=>q.key===question)?.options.find(o=>o.id===id);
        const spec=settings.settings.questions.find(q=>q.blockId===question)?.conditionalInputs?.[id];
        const selection=question==="field-type"?body.typeProfile:question==="field-activity"?body.activity:question==="field-modality"?body.modality:question==="field-language"?body.languages:question==="field-included"?body.prestaciones:question==="field-excluded"?body.excludedPrestaciones:body.filterSelections;
        if(!option||!spec||!arrayOfText(selection,30).includes(option.value))continue;
        const value=text(raw,160).replace(/[<>]/g,"");
        if(!value||spec.kind==="date"&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value)))||spec.kind==="number"&&!/^-?\d+(?:\.\d+)?$/.test(value))continue;
        if(question==="field-start"&&spec.kind==="date")conditionalStartDates.add(value);
        conditionalAnswers[key]=value;
        conditionalDetails.push({question,category:option.label,label:spec.placeholders[locale]||spec.placeholders.es||option.label,value});
      }
    }
    const startDate=typeof body.startDate==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(body.startDate)&&Number.isFinite(Date.parse(body.startDate))?body.startDate:(conditionalStartDates.size===1?[...conditionalStartDates][0]:"");
    const extraData = {
      publicationTitle: body.publicationTitle ?? "",
      ...(sourceMode?{sourceMode}:{}),
      name: body.name ?? "",
      phone: body.phone ?? "",
      city: text(body.destinationCity ?? body.city,120),
      destinationMapUrl: normalizeProviderLink(body.destinationMapUrl,"map")||"",
      startDate,
      keyCountries:publicationPlan==="featured"?arrayOfText(body.keyCountries,20):[],
      travelOrientation:publicationPlan==="featured"?text(body.travelOrientation,500):"",
      sourceDescription:text(body.sourceDescription,4000),
      conditionalAnswers,
      conditionalDetails,
      destinationCity: text(body.destinationCity ?? body.city,120),
      isOfrezco: body.isOfrezco===true,
      isIntermediario: body.isIntermediario===true,
      providerDescription: text(body.providerDescription,500),
      providerStartYear: text(body.providerStartYear,4),
      requirements: text(body.requirements,500),
      availability: text(body.availability,500),
      whatSearching: body.whatSearching ?? "",
      whatStop: body.whatStop ?? "",
      headquarterCountry: text(body.headquarterCountry,120),
      headquarterCity: text(body.headquarterCity,120),
      headquarterMapUrl: body.headquarterMapUrl ?? "",
      activity: body.activity ?? [],
      modality: body.modality ?? [],
      filterSelections: arrayOfText(body.filterSelections,20),
      prestaciones: body.prestaciones===undefined?undefined:arrayOfText(body.prestaciones,12),
      excludedPrestaciones: body.excludedPrestaciones===undefined?undefined:arrayOfText(body.excludedPrestaciones,12).filter(value=>!arrayOfText(body.prestaciones,12).includes(value)),
      languages: body.languages ?? [],
      receivingCountriesMode: body.receivingCountriesMode ?? "all",
      receivingCountries: body.receivingCountries ?? [],
      venues: isNewFreePublication ? arrayOfObjects(body.venues, 1) : (body.venues ?? []),
      images: isNewFreePublication ? (Array.isArray(body.images) ? body.images.slice(0,1) : []) : (body.images ?? []),
      imageAssets: isNewFreePublication ? arrayOfObjects(body.imageAssets, 1) : (body.imageAssets ?? []),
      providerLogo: publicationPlan==="basic_free"&&requestKind==="new_publication"?"":body.providerLogo ?? "",
      providerLogoAsset: publicationPlan==="basic_free"&&requestKind==="new_publication"?null:body.providerLogoAsset ?? null,
      included: body.included ?? "",
      notIncluded: body.notIncluded ?? "",
      professionalLink: isNewFreePublication ? "" : (body.professionalLink ?? ""),
      whatsappLink: isNewFreePublication ? "" : (body.whatsappLink ?? ""),
      travelerContactLink: isNewFreePublication ? "" : (body.travelerContactLink ?? ""),
      socialLinks: isNewFreePublication ? [] : (body.socialLinks ?? []),
      socialLinksDetailed: isNewFreePublication ? [] : (body.socialLinksDetailed ?? []),
      price: body.price ?? "",
      currency: body.currency ?? "",
      priceByCurrency: body.priceByCurrency ?? [],
      priceNegotiable: body.priceNegotiable === true,
      pricePeriod: ["month","week","day","year","once"].includes(String(body.pricePeriod))?String(body.pricePeriod):"",
      promoCode: requestedPromoCode,
      promoMeta,
      category: body.category ?? [],
      typeProfile: body.typeProfile ?? [],
      publicationPlan,
      ...(featuredQuote ? {pricingOption,featuredQuote} : {}),
      planDurationDays: effectivePlanDurationDays,
      paymentStatus: isFreePromo ? "paid" : (isPaidPlanNeedingCheckout ? "pending" : (publicationPlan === "basic_free" ? "not_applicable" : "pending")),
      paymentType: publicationPlan === "monthly" ? "monthly" : (publicationPlan === "featured" ? "one_time" : ""),
      planType: publicationPlan === "monthly" ? "featured_monthly" : (publicationPlan === "featured" ? "featured_120d" : ""),
      requestKind,
      previousPlan: String(body.previousPlan ?? "").trim(),
      requestedPlan:
        publicationPlan === "featured"
          ? `Destacado ${effectivePlanDurationDays} días`
          : publicationPlan === "monthly"
            ? "Plan mensual"
            : (String(body.requestedPlan ?? "").trim() || "Gratis 60 días"),
      sourceServiceId,
      sourcePublicationId,
      planAmount,
      planCurrency,
      discountedPlanAmount: promoMeta ? Number(promoMeta.finalAmount ?? 0) : null,
      acceptedTerms: body.acceptedTerms === true,
      submittedViaPortal,
      portalOwnerEmail,
      submittedEmail: String(body.email ?? "").trim(),
      locale: body.locale ?? "es",
      matchAlertEnabled: body.matchAlertEnabled === true,
      matchAlertSearchUrl: String(body.matchAlertSearchUrl ?? "").trim(),
      matchAlertCreatedAt: String(body.matchAlertCreatedAt ?? new Date().toISOString()).trim(),
      matchAlertSentPublicationIds: Array.isArray(body.matchAlertSentPublicationIds) ? body.matchAlertSentPublicationIds : [],
      interestSource: String(body.interestSource ?? "").trim(),
      approvedAt: null,
      promoCodeCounted: isFreePromo,
      expirationAt: addUtcDays(new Date(), effectivePlanDurationDays).toISOString(),
    };

    if (isFreePromo) {
      await ensurePromoRedemptionsTable();
      await ensureTravelServicePaymentsTable();
    }
    await ensureMailDelivery();
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`
        INSERT INTO ${q('travel_services')} (
          id, ${q(schema.typeCol)}, category, ${q('typeProfile')}, email, ${q('isOfrezco')}, ${q('isIntermediario')},
          country, ${q('destinationCountry')}, ${q(schema.searchingCol)}, ${q(schema.statusCol)}, contanos, website, ${q('createdAt')}, ${q('updatedAt')}
        ) VALUES (
          $1,$2,${categorySqlValue},${typeProfileSqlValue},$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW(),NOW()
        )
      `,
        id,
        String(body.taxonomyType || 'oferente'),
        categoryValue,
        typeProfileValue,
        persistedEmail,
        Boolean(body.isOfrezco),
        Boolean(isPartnerPromoApplicant),
        String(body.country ?? ''),
        String(body.destinationCountry ?? ''),
        JSON.stringify(extraData),
        initialStatus,
        String(body.contanos ?? ''),
        String(body.website ?? ''),
      );

      if (isFreePromo && validatedPromo) {
        await reservePromoRedemption(tx, validatedPromo, id, persistedEmail, verifiedPartner);
      }

      if (isFreePromo) {
        const completedPayment = await createCompletedTravelServicePayment({
          serviceId: id,
          payerEmail: persistedEmail,
          amount: 0,
          currency: planCurrency,
          promoCode: requestedPromoCode,
          provider: "promo_code",
          paymentType: publicationPlan === "monthly" ? "monthly" : "one_time",
          planType: publicationPlan === "monthly" ? "featured_monthly" : "featured_120d",
          requestKind: String(body.requestKind ?? "").trim() || undefined,
          previousPlan: String(body.previousPlan ?? "").trim() || undefined,
          requestedPlan:
            publicationPlan === "featured"
              ? `Destacado ${effectivePlanDurationDays} días`
              : publicationPlan === "monthly"
                ? "Plan mensual"
                : undefined,
          sourceServiceId: String(body.sourceServiceId ?? "").trim() || undefined,
          raw: { promoCode: requestedPromoCode, promoMeta, freePromo: true },
        }, tx);
        if (validatedPromo) await bindPromoReservation(tx, validatedPromo.id, id, completedPayment.externalReference);
      }
      if (persistedEmail && !isPaidPlanNeedingCheckout) await queueReceipt(tx, id, {email:persistedEmail, locale:String(body.locale ?? "es"), recipientName:String(body.name ?? "").trim(), isFeaturedPayment:publicationPlan==="featured" || publicationPlan==="monthly",isFreePromo});
    });

    const createdHistory = await getTravelServiceHistorySourceById(id);
    if (createdHistory) {
      await syncTravelServiceHistorySafely({
        ...createdHistory,
        isDeleted: false,
      });
    }

    if (persistedEmail && !isPaidPlanNeedingCheckout) await deliverReceipt(id).catch(() => null);

    const response = NextResponse.json({ ok: true, id, isFreePromo, paymentStatus: isFreePromo ? "paid" : (isPaidPlanNeedingCheckout ? "pending" : "") }, { status: 201 });
    if (publicationPlan === "featured") setCheckoutAccess(response, id, persistedEmail);
    return response;
  } catch (error) {
    if (error instanceof Error && error.message === "PROMO_NOT_AVAILABLE") return NextResponse.json({ ok: false, error: "El cupón ya no está disponible." }, { status: 409 });
    return NextResponse.json(
      { error: 'No se pudo registrar la solicitud. Vuelve a intentarlo.', ok: false },
      { status: 500 }
    )
  }
}

export async function PUT(request: Request) {
  try {
    try {
      await ensureSameOriginRequest();
    } catch {
      return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
    }
    const guard = await requireAdmin();
    if (guard.error) return guard.error;

    const body = await request.json();
    const id = String(body?.id ?? "").trim();
    const status = normalizePersistedTravelServiceStatus(String(body?.status ?? ""));
    const reason = String(body?.reason ?? "").trim();
    if (!id || !status) return NextResponse.json({ ok: false, error: 'id and status are required' }, { status: 400 });
    if ((status === "rejected" || status === "needs_info") && !reason) {
      return NextResponse.json({ ok: false, error: "reason is required for rejected and needs_info" }, { status: 400 });
    }

    const schema = await detectServiceSchema();
    const current = await prisma.$queryRawUnsafe<Array<{ email: string; currentStatus: string | null; whatSearching: string | null }>>(`
      SELECT email, ${q(schema.statusCol)} as "currentStatus", ${q(schema.searchingCol)} as "whatSearching"
      FROM ${q('travel_services')}
      WHERE id = $1
      LIMIT 1
    `, id);
    const target = current[0];
    if (!target) return NextResponse.json({ ok: false, error: "Travel service not found" }, { status: 404 });

    let extra: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(String(target.whatSearching ?? "{}"));
      if (parsed && typeof parsed === "object") extra = parsed as Record<string, unknown>;
    } catch {
      extra = {};
    }
    const previousStatus = normalizePersistedTravelServiceStatus(String(target.currentStatus ?? ""));
    const previousReason = String(extra.statusReason ?? "").trim();
    const nowIso = new Date().toISOString();
    extra.statusReason = reason || null;
    extra.statusUpdatedAt = nowIso;
    const normalizedPublicationPlan = String(extra.publicationPlan ?? extra.requestedPlan ?? extra.planType ?? "").trim().toLowerCase();
    const isMonthlyRequest = ["monthly", "featured_monthly"].includes(normalizedPublicationPlan);
    if (status === "aprobado" || status === "approved") {
      if (!String(extra.approvedAt ?? "").trim()) extra.approvedAt = nowIso;
      const currentExpiryRaw = String(extra.expirationAt ?? "").trim();
      const currentExpiry = currentExpiryRaw ? new Date(currentExpiryRaw) : null;
      if (!currentExpiry || Number.isNaN(currentExpiry.getTime())) {
        const plan = String(extra.publicationPlan ?? "basic_free").toLowerCase();
        const until = approvalExpiryForPlan(plan, new Date(), Number(extra.planDurationDays ?? 120));
        extra.expirationAt = until.toISOString();
      }
    } else if (status === "rejected" && isMonthlyRequest) {
      extra.monthlyAutoRenew = false;
      extra.monthlyCancelAtPeriodEnd = true;
      extra.monthlySubscriptionStatus = "cancelled";
      extra.monthlySubscriptionCancelledAt = nowIso;
      extra.monthlySubscriptionCancelReason = "admin_rejected";
      extra.monthlySubscriptionCancelSource = "admin_review";
    }

    const isPublicationChangeRequest = isPublicationLinkedReviewRequest(extra);
    const isPublicationRenewalRequest = isPublicationLinkedRenewalRequest(extra);
    let publicationChangeResult: { applied: boolean; publicationTitle: string; publicationUrl: string } | null = null;
    if (isPublicationRenewalRequest && ["aprobado", "approved", "accepted"].includes(status)) {
      const ownerEmail = resolvePortalOwnerEmail(extra, target.email);
      publicationChangeResult = await applyPublicationRenewalRequest(extra, id, ownerEmail);
    } else if (isPublicationChangeRequest && ["aprobado", "approved", "accepted"].includes(status)) {
      const ownerEmail = resolvePortalOwnerEmail(extra, target.email);
      publicationChangeResult = await applyPublicationChangeRequest(extra, id, ownerEmail);
    }

    await prisma.$executeRawUnsafe(`
      UPDATE ${q('travel_services')}
      SET ${q(schema.statusCol)} = $1, ${q(schema.searchingCol)} = $2, ${q('updatedAt')} = NOW()
      WHERE id = $3
    `, status, JSON.stringify(extra), id);

    const updatedHistory = await getTravelServiceHistorySourceById(id);
    if (updatedHistory) {
      await syncTravelServiceHistorySafely({
        ...updatedHistory,
        lifecycleStatus: status,
        isDeleted: false,
      });
    }

    if (status === "rejected" && isMonthlyRequest) {
      const linkedPublicationIds = Array.from(
        new Set(
          [id, String(extra.sourceServiceId ?? "").trim()]
            .map((value) => String(value ?? "").trim())
            .filter(Boolean),
        ),
      );
      for (const linkedSourceId of linkedPublicationIds) {
        await prisma.$executeRawUnsafe(
          `
            UPDATE publications
            SET fields = COALESCE(fields, '{}'::jsonb) || $2::jsonb,
                ${q('updatedAt')} = NOW()
            WHERE COALESCE(fields->>'sourceServiceId', '') = $1
          `,
          linkedSourceId,
          JSON.stringify({
            monthlyAutoRenew: false,
            monthlyCancelAtPeriodEnd: true,
            monthlySubscriptionStatus: "cancelled",
            monthlySubscriptionCancelledAt: nowIso,
            monthlySubscriptionCancelReason: "admin_rejected",
            monthlySubscriptionCancelSource: "admin_review",
            monthlyCancellationNotice: "subscription_cancelled_by_admin_rejection",
          }),
        );
      }
    }

    if (shouldSendStatusEmail({
      previousStatus,
      nextStatus: status,
      previousReason,
      nextReason: reason,
    })) {
      const extraEmailCandidates = [
        extra.portalOwnerEmail,
        target.email,
        extra.email,
        (extra.draftData as Record<string, unknown> | undefined)?.email,
      ].map((value) => normalizeEmail(value));
      const recipientEmail = extraEmailCandidates.find((value) => isValidEmail(value)) ?? "";
      const locale = resolveProviderLocale(extra);
      const recipientName = String(extra.name ?? "").trim() || await getProviderPortalProfileName(recipientEmail || normalizeEmail(target.email)).catch(() => "");
      const latestPayment = await getLatestTravelServicePaymentByServiceId(id).catch(() => null);
      const normalizedPaymentStatus = normalizeProviderPaymentStatusForService(String(latestPayment?.status ?? extra.paymentStatus ?? ""));
      const paymentConfirmed = isConfirmedPaymentStatus(latestPayment?.status) ||
        isConfirmedPaymentStatus(latestPayment?.returnStatus) ||
        normalizedPaymentStatus === "paid" ||
        String(extra.paymentStatus ?? "").trim().toLowerCase() === "paid";

      if (!recipientEmail) {
        console.warn("[travel-services] Estado guardado sin email de destinatario", { id, status });
      } else if (isPublicationChangeRequest) {
        try {
          if (["aprobado", "approved", "accepted"].includes(status)) {
            await sendPublicationChangeStatusEmail({
              email: recipientEmail,
              status: "aprobado",
              locale,
              recipientName,
              publicationTitle: publicationChangeResult?.publicationTitle || String(extra.publicationTitle ?? ""),
              publicationUrl: publicationChangeResult?.publicationUrl || (
                String(extra.sourcePublicationId ?? "").trim()
                  ? `${getFrontendBaseUrl()}/publicacion/${encodeURIComponent(String(extra.sourcePublicationId ?? "").trim())}`
                  : undefined
              ),
            });
          } else if (status === "needs_info") {
            const magicLink = await createProviderPortalResumeMagicLink({
              email: recipientEmail,
              submissionId: id,
            });
            if (!magicLink.link) {
              console.warn("[travel-services] No se pudo generar magic link para edit needs_info", { id, email: recipientEmail, throttled: magicLink.throttled });
            } else {
              await sendPublicationChangeStatusEmail({
                email: recipientEmail,
                status: "falta info",
                locale,
                recipientName,
                publicationTitle: String(extra.publicationTitle ?? ""),
                resumeUrl: magicLink.link,
                statusReason: reason,
              });
            }
          } else if (status === "rejected") {
            await sendPublicationChangeStatusEmail({
              email: recipientEmail,
              status: "rechazado",
              locale,
              recipientName,
              publicationTitle: String(extra.publicationTitle ?? ""),
              statusReason: reason,
            });
          }
        } catch (mailError) {
          console.warn("[travel-services] Fallo envio email edit_publication", { id, email: recipientEmail, error: mailError instanceof Error ? mailError.message : "unknown" });
        }
      } else if (["aprobado", "approved", "accepted"].includes(status)) {
        try {
          const basePanelUrl = `${getFrontendBaseUrl()}/panel-oferente`;
          const magicLink = await createProviderPortalMagicLink(recipientEmail).catch((error) => {
            console.warn("[travel-services] No se pudo generar magic link para accepted", { id, email: recipientEmail, error: error instanceof Error ? error.message : "unknown" });
            return { throttled: false, link: "" };
          });
          const portalPanelUrl = magicLink.link || basePanelUrl;
          await sendTravelServiceStatusEmail({
            email: recipientEmail,
            status: "aprobado",
            locale,
            recipientName,
            portalPanelUrl,
          });
        } catch (mailError) {
          console.warn("[travel-services] Fallo envio email accepted", { id, email: recipientEmail, error: mailError instanceof Error ? mailError.message : "unknown" });
        }
      } else if (status === "needs_info") {
        try {
          const magicLink = await createProviderPortalResumeMagicLink({
            email: recipientEmail,
            submissionId: id,
          });
          if (!magicLink.link) {
            console.warn("[travel-services] No se pudo generar magic link para needs_info", { id, email: recipientEmail, throttled: magicLink.throttled });
          } else {
            await sendNeedsInfoEmail({
              email: recipientEmail,
              locale,
              recipientName,
              statusReason: reason,
              resumeUrl: magicLink.link,
            });
          }
        } catch (mailError) {
          console.warn("[travel-services] Fallo envio email needs_info", { id, email: recipientEmail, error: mailError instanceof Error ? mailError.message : "unknown" });
        }
      } else if (status === "rejected") {
        try {
          await sendRejectedEmail({
            email: recipientEmail,
            locale,
            recipientName,
            statusReason: reason,
            paymentConfirmed,
          });
        } catch (mailError) {
          console.warn("[travel-services] Fallo envio email rejected", { id, email: recipientEmail, error: mailError instanceof Error ? mailError.message : "unknown" });
        }
      }
    }

    return NextResponse.json({ ok: true, item: { id, status } });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'unknown' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    try {
      await ensureSameOriginRequest();
    } catch {
      return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
    }
    const guard = await requireAdmin();
    if (guard.error) return guard.error;

    const { searchParams } = new URL(request.url);
    const id = String(searchParams.get("id") ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "id is required" }, { status: 400 });
    const schema = await detectServiceSchema();
    const currentRows = await prisma.$queryRawUnsafe<Array<{ whatSearching: string | null }>>(
      `
        SELECT ${q(schema.searchingCol)} as "whatSearching"
        FROM ${q("travel_services")}
        WHERE id = $1
        LIMIT 1
      `,
      id,
    );
    const currentRow = currentRows[0];
    if (!currentRow) {
      return NextResponse.json({ ok: false, error: "Travel service not found" }, { status: 404 });
    }

    const extra = parseExtraData(currentRow.whatSearching);
    const nowIso = new Date().toISOString();
    extra.adminArchived = true;
    extra.adminArchivedAt = nowIso;
    if (!String(extra.deletedAt ?? "").trim()) {
      extra.deletedAt = nowIso;
    }

    const currentHistory = await getTravelServiceHistorySourceById(id);
    if (currentHistory) {
      await syncTravelServiceHistorySafely({
        ...currentHistory,
        isDeleted: true,
        deletedAt: new Date(),
        updatedAt: new Date(),
      });
    }

    await prisma.$executeRawUnsafe(
      `
        UPDATE ${q("travel_services")}
        SET ${q(schema.searchingCol)} = $1, ${q("updatedAt")} = NOW()
        WHERE id = $2
      `,
      JSON.stringify(extra),
      id,
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
