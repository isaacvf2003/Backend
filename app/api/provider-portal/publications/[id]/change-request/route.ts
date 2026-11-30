import crypto from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getProviderPortalSession } from "@/app/api/_lib/providerPortal";
import { getTravelServiceHistorySourceById, upsertDashboardServiceHistory } from "@/app/api/_lib/dashboardHistory";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type ServiceSchema = {
  typeCol: "typeForm" | "taxonomyType";
  statusCol: "whatStop" | "status";
  categoryIsJson: boolean;
  typeProfileIsJson: boolean;
};

function q(identifier: string) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function normalizeEmail(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizePlanType(value: unknown) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (
    raw === "featured" ||
    raw === "featured_120d" ||
    raw === "featured_180d" ||
    raw.includes("featured") ||
    raw.includes("destacad")
  ) {
    return "featured";
  }
  if (
    raw === "monthly" ||
    raw === "featured_monthly" ||
    raw.includes("monthly") ||
    raw.includes("mensual")
  ) {
    return "monthly";
  }
  return "basic_free";
}

function parseObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function text(value: unknown, max = 1000) {
  return String(value ?? "").trim().slice(0, max);
}

function textArray(value: unknown, maxItems = 20, maxLen = 120) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => text(entry, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function objectArray(value: unknown, maxItems = 20) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry))
    .slice(0, maxItems);
}

function normalizeLocale(value: unknown) {
  const raw = String(value ?? "es").trim().toLowerCase();
  if (raw.startsWith("en")) return "en";
  if (raw.startsWith("pt")) return "pt";
  if (raw.startsWith("it")) return "it";
  return "es";
}

async function detectServiceSchema(): Promise<ServiceSchema> {
  try {
    const cols = await prisma.$queryRaw<Array<{ column_name: string; udt_name: string }>>`
      SELECT column_name, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'travel_services'
    `;
    const names = new Set(cols.map((c) => String(c.column_name)));
    const byName = new Map(cols.map((c) => [String(c.column_name), String(c.udt_name).toLowerCase()]));
    return {
      typeCol: names.has("typeForm") ? "typeForm" : "taxonomyType",
      statusCol: names.has("whatStop") ? "whatStop" : "status",
      categoryIsJson: ["json", "jsonb"].includes(byName.get("category") ?? ""),
      typeProfileIsJson: ["json", "jsonb"].includes(byName.get("typeProfile") ?? ""),
    };
  } catch {
    return { typeCol: "typeForm", statusCol: "whatStop", categoryIsJson: false, typeProfileIsJson: false };
  }
}

function sanitizePublicationChange(body: Record<string, unknown>, planType: "basic_free" | "featured" | "monthly") {
  const category = textArray(body.category, 12);
  const typeProfile = textArray(body.typeProfile, 12);
  const cleanVenue = {
    country: text(body.headquarterCountry ?? body.destinationCountry, 120),
    city: text(body.headquarterCity ?? body.city, 120),
    mapUrl: text(body.headquarterMapUrl ?? body.destinationMapUrl, 700),
  };
  const priceByCurrency = objectArray(body.priceByCurrency, 8).map((entry) => {
    const item = entry as Record<string, unknown>;
    return {
      currency: text(item.currency, 12).toUpperCase(),
      amount: text(item.amount, 60),
    };
  }).filter((entry) => entry.currency || entry.amount);
  const socialLinksDetailed = objectArray(body.socialLinksDetailed, 12).map((entry) => {
    const item = entry as Record<string, unknown>;
    return {
      kind: text(item.kind, 40) || "web",
      label: text(item.label, 80),
      url: text(item.url, 700),
    };
  }).filter((entry) => entry.url);

  const incomingVenues = objectArray(body.venues, 8).map((entry) => {
    const item = entry as Record<string, unknown>;
    return {
      country: text(item.country, 120),
      city: text(item.city, 120),
      mapUrl: text(item.mapUrl, 700),
    };
  }).filter((v) => v.country || v.city || v.mapUrl);
  const resolvedVenues = incomingVenues.length
    ? incomingVenues
    : (cleanVenue.country || cleanVenue.city || cleanVenue.mapUrl ? [cleanVenue] : []);
  const faqs = objectArray(body.faqs, 8).map((entry) => {
    const item = entry as Record<string, unknown>;
    return {
      question: text(item.question, 220),
      answer: text(item.answer, 600),
    };
  }).filter((item) => item.question || item.answer);

  const safe: Record<string, unknown> = {
    requestKind: "edit_publication",
    status: "pendiente",
    publicationTitle: text(body.publicationTitle, 220),
    name: text(body.name, 160),
    phone: text(body.phone, 80),
    typeProfile,
    category,
    activity: textArray(body.activity, 20),
    modality: textArray(body.modality, 20),
    filterOptionIds: textArray(body.filterOptionIds, 60),
    filterOptionLabels:
      body.filterOptionLabels && typeof body.filterOptionLabels === "object" && !Array.isArray(body.filterOptionLabels)
        ? body.filterOptionLabels
        : {},
    applicationDeadline: text(body.applicationDeadline, 40),
    isOfrezco: body.isOfrezco === true,
    isIntermediario: body.isIntermediario === true,
    destinationCountry: text(body.destinationCountry ?? body.country, 120),
    country: text(body.country ?? body.destinationCountry, 120),
    city: cleanVenue.city,
    destinationMapUrl: cleanVenue.mapUrl,
    headquarterCountry: cleanVenue.country,
    headquarterCity: cleanVenue.city,
    headquarterMapUrl: cleanVenue.mapUrl,
    venues: resolvedVenues,
    receivingCountriesMode: text(body.receivingCountriesMode, 20) === "only" ? "only" : "all",
    receivingCountries: textArray(body.receivingCountries, 80),
    languages: textArray(body.languages, 20),
    contanos: text(body.contanos, 500),
    website: text(body.website, 700),
    images: textArray(body.images, planType === "basic_free" ? 1 : 5, 1000000),
    imageAssets: objectArray(body.imageAssets, planType === "basic_free" ? 1 : 5),
    socialLinks: socialLinksDetailed.map((entry) => entry.url),
    socialLinksDetailed,
    price: text(body.price, 60),
    currency: text(body.currency, 12).toUpperCase(),
    priceByCurrency,
    priceNegotiable: body.priceNegotiable === true,
    pricePeriod: text(body.pricePeriod, 40) || "month",
    publicationPlan: planType,
    requestedPlan: planType === "monthly" ? "featured_monthly" : planType === "featured" ? "featured_120d" : "basic_free",
    previousPlan: planType,
    locale: normalizeLocale(body.locale),
    acceptedTerms: body.acceptedTerms === true,
    submittedViaPortal: true,
  };

  if (planType === "featured" || planType === "monthly") {
    safe.images = textArray(body.images, 5, 1000000);
    safe.imageAssets = objectArray(body.imageAssets, 5);
    safe.providerLogo = text(body.providerLogo, 1000000);
    safe.providerLogoAsset = parseObject(body.providerLogoAsset);
    safe.included = text(body.included, 500);
    safe.notIncluded = text(body.notIncluded, 500);
    safe.providerDescription = text(body.providerDescription ?? body.providerInfo, 1500);
    safe.durationSchedule = text(body.durationSchedule, 300);
    safe.highlightBenefit = text(body.highlightBenefit, 300);
    safe.howToStartSteps = textArray(body.howToStartSteps, 6);
    safe.faqs = faqs;
  }

  return safe;
}

async function syncHistorySafely(sourceId: string) {
  try {
    const createdHistory = await getTravelServiceHistorySourceById(sourceId);
    if (createdHistory) {
      await upsertDashboardServiceHistory({ ...createdHistory, isDeleted: false });
    }
  } catch (error) {
    console.error("[provider-portal/change-request] No se pudo sincronizar historial", sourceId, error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    try {
      await ensureSameOriginRequest();
    } catch {
      return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
    }

    const session = await getProviderPortalSession();
    if (!session?.email) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

    const { id: rawPublicationId } = await context.params;
    const publicationId = text(rawPublicationId, 120);
    if (!publicationId) return NextResponse.json({ ok: false, error: "publication id is required" }, { status: 400 });

    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `
        SELECT id, title, featured, fields
        FROM publications
        WHERE id = $1
        LIMIT 1
      `,
      publicationId,
    );
    const publication = rows[0];
    if (!publication) return NextResponse.json({ ok: false, error: "publication not found" }, { status: 404 });

    const fields = parseObject(publication.fields);
    const ownerEmail = normalizeEmail(fields.providerEmail);
    const sessionEmail = normalizeEmail(session.email);
    if (!ownerEmail || ownerEmail !== sessionEmail) {
      return NextResponse.json({ ok: false, error: "publication not found" }, { status: 404 });
    }

    const body = parseObject(await request.json().catch(() => ({})));
    const planType = normalizePlanType(fields.publicationPlan ?? fields.requestedPlan ?? fields.planType ?? (publication.featured ? "featured" : "basic_free"));
    const extra = sanitizePublicationChange(body, planType);
    extra.sourcePublicationId = publicationId;
    extra.sourceServiceId = text(fields.sourceServiceId ?? body.sourceServiceId, 120);
    extra.portalOwnerEmail = sessionEmail;
    extra.email = sessionEmail;
    extra.publicationTitle = text(body.publicationTitle || publication.title, 220);
    extra.createdFromPublicationChange = true;

    const id = crypto.randomUUID();
    const schema = await detectServiceSchema();
    const category = Array.isArray(extra.category) ? extra.category : [];
    const typeProfile = Array.isArray(extra.typeProfile) ? extra.typeProfile : [];
    const categorySqlValue = schema.categoryIsJson ? "$3::jsonb" : "$3";
    const typeProfileSqlValue = schema.typeProfileIsJson ? "$4::jsonb" : "$4";
    const categoryValue = schema.categoryIsJson ? JSON.stringify(category) : String(category[0] ?? "");
    const typeProfileValue = schema.typeProfileIsJson ? JSON.stringify(typeProfile) : String(typeProfile[0] ?? "");

    await prisma.$executeRawUnsafe(
      `
        INSERT INTO travel_services (
          id, ${q(schema.typeCol)}, category, ${q("typeProfile")}, email, ${q("isOfrezco")}, ${q("isIntermediario")},
          country, ${q("destinationCountry")}, ${q("whatSearching")}, ${q(schema.statusCol)}, contanos, website, ${q("createdAt")}, ${q("updatedAt")}
        ) VALUES (
          $1,$2,${categorySqlValue},${typeProfileSqlValue},$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW(),NOW()
        )
      `,
      id,
      "oferente",
      categoryValue,
      typeProfileValue,
      sessionEmail,
      Boolean(extra.isOfrezco),
      Boolean(extra.isIntermediario),
      String(extra.country ?? extra.destinationCountry ?? ""),
      String(extra.destinationCountry ?? extra.country ?? ""),
      JSON.stringify(extra),
      "pendiente",
      String(extra.contanos ?? ""),
      String(extra.website ?? ""),
    );

    await syncHistorySafely(id);
    return NextResponse.json({ ok: true, id, item: { id, status: "pendiente" } }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
