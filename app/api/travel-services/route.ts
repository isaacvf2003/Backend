import { prisma } from '@/app/lib/prisma'
import { NextResponse } from 'next/server'
import { sendNeedsInfoEmail, sendRejectedEmail, sendTravelServiceReceivedEmail, sendTravelServiceStatusEmail } from '@/app/api/_lib/adminMail';
import { getTravelServiceHistorySourceById, upsertDashboardServiceHistory } from '@/app/api/_lib/dashboardHistory';
import { findPromoCodeByCode, normalizePromoCode, promoCodeStatus } from '@/app/api/_lib/promoCodes';
import { createProviderPortalMagicLink, createProviderPortalResumeMagicLink, getFrontendBaseUrl, getProviderPortalProfileName } from '@/app/api/_lib/providerPortal';
import { getLatestTravelServicePaymentByServiceId } from '@/app/api/_lib/travelServiceBilling';
import { normalizeProviderPaymentStatusForService } from '@/app/api/_lib/travelServicePaymentFlow';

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
  const plan = String(extra.publicationPlan ?? "basic_free").trim().toLowerCase();
  if (plan !== "featured" && plan !== "monthly") return true;
  const paymentStatus = String(extra.paymentStatus ?? "").trim().toLowerCase();
  return paymentStatus === "paid";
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

export async function GET() {
  try {
    const schema = await detectServiceSchema();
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
        headquarterCountry: String(extra.headquarterCountry ?? row.destinationCountry ?? ''),
        city: String(extra.city ?? ''),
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
        planAmount: Number(extra.planAmount ?? 0),
        planCurrency: String(extra.planCurrency ?? "USD"),
        discountedPlanAmount: Number(extra.discountedPlanAmount ?? 0),
        acceptedTerms: Boolean(extra.acceptedTerms),
        createdAt: String(row.createdAt ?? ''),
        updatedAt: String(row.updatedAt ?? ''),
      };
    }).filter((item) => {
      const extra = parseExtraData(item.whatSearching);
      return shouldExposeInAdmin(extra);
    });

    return NextResponse.json({ ok: true, items });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const id = crypto.randomUUID();
    const schema = await detectServiceSchema();
    const publicationPlan = String(body.publicationPlan ?? "basic_free").trim().toLowerCase();
    const initialStatus = publicationPlan === "featured" || publicationPlan === "monthly"
      ? "pendiente_pago"
      : String(body.status ?? "pendiente");
    const explicitExpirationRaw = String(body.expirationAt ?? body.expiration ?? "").trim();
    const explicitExpiration = explicitExpirationRaw ? new Date(explicitExpirationRaw) : null;
    const requestedPromoCode = normalizePromoCode(String(body.promoCode ?? ""));
    const rawPlanAmount = Number(body.planAmount ?? 0);
    const planAmount = Number.isFinite(rawPlanAmount) && rawPlanAmount > 0 ? rawPlanAmount : 0;
    const isPartnerPromoApplicant = body.isIntermediario === true;
    const portalOwnerEmail = normalizeEmail(body.portalOwnerEmail ?? body.email ?? "");
    const submittedViaPortal = body.submittedViaPortal === true;
    const persistedEmail = submittedViaPortal && isValidEmail(portalOwnerEmail)
      ? portalOwnerEmail
      : String(body.email ?? '').trim();
    let promoMeta: Record<string, unknown> | null = null;

    if ((publicationPlan === "featured" || publicationPlan === "monthly") && requestedPromoCode) {
      const promo = await findPromoCodeByCode(requestedPromoCode);
      if (!promo) {
        return NextResponse.json({ ok: false, reason: "invalid", errorCode: "promo_invalid", error: "Codigo promocional invalido." }, { status: 400 });
      }
      const status = promoCodeStatus(promo, { isPartner: isPartnerPromoApplicant });
      if (!status.valid) {
        if (status.reason === "partner_only") {
          return NextResponse.json({ ok: false, reason: status.reason, errorCode: "promo_partner_only", error: "Este codigo promocional aplica solo a partners/intermediarios." }, { status: 400 });
        }
        if (status.reason === "expired") {
          return NextResponse.json({ ok: false, reason: status.reason, errorCode: "promo_expired", error: "El codigo promocional ya vencio." }, { status: 400 });
        }
        if (status.reason === "max_uses_reached") {
          return NextResponse.json({ ok: false, reason: status.reason, errorCode: "promo_max_uses_reached", error: "El codigo promocional ya alcanzo su limite de uso." }, { status: 400 });
        }
        return NextResponse.json({ ok: false, reason: status.reason ?? "inactive", errorCode: "promo_inactive", error: "El codigo promocional no esta activo." }, { status: 400 });
      }
      const finalAmount = planAmount > 0
        ? Number((planAmount * (1 - promo.discountPercent / 100)).toFixed(2))
        : 0;
      promoMeta = {
        code: promo.code,
        promoId: promo.id,
        discountPercent: promo.discountPercent,
        scope: promo.scope,
        originalAmount: planAmount > 0 ? planAmount : null,
        finalAmount: planAmount > 0 ? finalAmount : null,
      };
    }

    const categoryRaw = Array.isArray(body.category) ? body.category[0] ?? '' : body.category ?? '';
    const typeProfileRaw = Array.isArray(body.typeProfile) ? body.typeProfile[0] ?? '' : body.typeProfile ?? '';
    const categoryValue = schema.categoryIsJson ? JSON.stringify(categoryRaw) : String(categoryRaw);
    const typeProfileValue = schema.typeProfileIsJson ? JSON.stringify(typeProfileRaw) : String(typeProfileRaw);
    const categorySqlValue = schema.categoryIsJson ? "CAST($3 AS jsonb)" : "$3";
    const typeProfileSqlValue = schema.typeProfileIsJson ? "CAST($4 AS jsonb)" : "$4";

    const extraData = {
      name: body.name ?? "",
      phone: body.phone ?? "",
      city: body.city ?? "",
      destinationMapUrl: body.destinationMapUrl ?? "",
      whatSearching: body.whatSearching ?? "",
      whatStop: body.whatStop ?? "",
      headquarterCountry: body.headquarterCountry ?? "",
      headquarterCity: body.headquarterCity ?? "",
      headquarterMapUrl: body.headquarterMapUrl ?? "",
      activity: body.activity ?? [],
      modality: body.modality ?? [],
      languages: body.languages ?? [],
      receivingCountriesMode: body.receivingCountriesMode ?? "all",
      receivingCountries: body.receivingCountries ?? [],
      venues: body.venues ?? [],
      images: body.images ?? [],
      imageAssets: body.imageAssets ?? [],
      providerLogo: body.providerLogo ?? "",
      providerLogoAsset: body.providerLogoAsset ?? null,
      included: body.included ?? "",
      notIncluded: body.notIncluded ?? "",
      professionalLink: body.professionalLink ?? "",
      whatsappLink: body.whatsappLink ?? "",
      travelerContactLink: body.travelerContactLink ?? "",
      socialLinks: body.socialLinks ?? [],
      price: body.price ?? "",
      currency: body.currency ?? "",
      priceByCurrency: body.priceByCurrency ?? [],
      priceNegotiable: body.priceNegotiable === true,
      promoCode: requestedPromoCode,
      promoMeta,
      category: body.category ?? [],
      typeProfile: body.typeProfile ?? [],
      publicationPlan,
      requestKind: String(body.requestKind ?? "").trim(),
      previousPlan: String(body.previousPlan ?? "").trim(),
      requestedPlan: String(body.requestedPlan ?? "").trim(),
      sourceServiceId: String(body.sourceServiceId ?? "").trim(),
      planAmount: body.planAmount ?? 0,
      planCurrency: body.planCurrency ?? "USD",
      discountedPlanAmount: body.discountedPlanAmount ?? 0,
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
      expirationAt: explicitExpiration && !Number.isNaN(explicitExpiration.getTime())
        ? explicitExpiration.toISOString()
        : null,
    };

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
        Boolean(body.isIntermediario),
        String(body.country ?? ''),
        String(body.destinationCountry ?? ''),
        JSON.stringify(extraData),
        initialStatus,
        String(body.contanos ?? ''),
        String(body.website ?? ''),
      );

      if ((publicationPlan === "featured" || publicationPlan === "monthly") && promoMeta && requestedPromoCode) {
        await tx.$executeRawUnsafe(
          `
            UPDATE promo_codes
            SET used_count = used_count + 1,
                updated_at = NOW()
            WHERE code = $1
          `,
          requestedPromoCode,
        );
      }
    });

    const createdHistory = await getTravelServiceHistorySourceById(id);
    if (createdHistory) {
      await syncTravelServiceHistorySafely({
        ...createdHistory,
        isDeleted: false,
      });
    }

    if (String(body.email ?? "").trim()) {
      await sendTravelServiceReceivedEmail({
        email: String(body.email).trim(),
        locale: String(body.locale ?? "es"),
        recipientName: String(body.name ?? "").trim(),
      }).catch(() => null);
    }

    return NextResponse.json({ ok: true, id }, { status: 201 })
  } catch (error) {
    return NextResponse.json(
      { error: 'Error creating travel service', details: error instanceof Error ? error.message : 'unknown', ok: false },
      { status: 500 }
    )
  }
}

export async function PUT(request: Request) {
  try {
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
