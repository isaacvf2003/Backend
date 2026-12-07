import crypto from "crypto";
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { prisma } from "@/app/lib/prisma";

const PORTAL_COOKIE_NAME = "tg_provider_portal";
const MAGIC_LINK_MINUTES = 20;
const SESSION_DAYS = 15;

type ServiceSchema = {
  typeCol: "typeForm" | "taxonomyType";
  statusCol: "whatStop" | "status";
  searchingCol: "whatSearching";
};

type PortalCookiePayload = {
  email: string;
  kind: "provider-portal";
};

type PortalResumePayload = {
  email: string;
  submissionId: string;
  action: "resume_submission";
  exp: number;
  iat?: number;
};

function q(identifier: string) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function normalizeEmail(value: string) {
  return String(value ?? "").trim().toLowerCase();
}

function getPortalSecret() {
  const secret = process.env.PROVIDER_PORTAL_JWT_SECRET?.trim() || process.env.ADMIN_JWT_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") throw new Error("Provider portal secret is required");
    return "travelgrin-provider-portal-2026";
  }
  return secret;
}

export function getPortalCookieOptions() {
  const sameSite = process.env.PROVIDER_PORTAL_COOKIE_SAME_SITE === "none" ? "none" : "lax";
  const domain = process.env.PROVIDER_PORTAL_COOKIE_DOMAIN?.trim() || process.env.ADMIN_COOKIE_DOMAIN?.trim();
  return {
    httpOnly: true,
    sameSite,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    path: "/",
    ...(domain ? { domain } : {}),
  } as const;
}

export function getFrontendBaseUrl() {
  const envUrl = String(
    process.env.FRONTEND_URL ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.APP_URL ||
      "",
  )
    .trim()
    .replace(/\/$/, "");

  if (!envUrl) {
    if (process.env.NODE_ENV === "production") throw new Error("FRONTEND_URL is required for provider portal links");
    return "http://localhost:3000";
  }

  const url = new URL(envUrl);
  const local = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Invalid frontend origin for provider portal links");
  }
  return url.origin;
}

function hashMagicToken(token: string) {
  return crypto.createHash("sha256").update(`${getPortalSecret()}:${token}`).digest("hex");
}

function parseExtraData(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function extractProviderPaymentId(candidate: unknown) {
  const source = candidate && typeof candidate === "object" ? (candidate as Record<string, unknown>) : parseExtraData(candidate);
  const direct = String(
    source.provider_payment_id ??
    source.providerPaymentId ??
    source.payment_id ??
    source.id ??
    "",
  ).trim();
  if (direct) return direct;

  const nested = source.providerRaw && typeof source.providerRaw === "object"
    ? (source.providerRaw as Record<string, unknown>)
    : parseExtraData(source.providerRaw);
  return String(
    nested.provider_payment_id ??
    nested.providerPaymentId ??
    nested.payment_id ??
    nested.id ??
    "",
  ).trim();
}

function isConfirmedPaymentSnapshot(status: unknown, returnStatus: unknown) {
  const values = [status, returnStatus].map((value) => String(value ?? "").trim().toLowerCase());
  return values.some((value) => ["paid", "approved", "completed", "success", "ok", "accepted", "aceptado"].includes(value));
}

function chooseBetterPaymentSnapshot<
  T extends {
    status: string;
    returnStatus: string;
    providerPaymentId: string | null;
    paidAt?: string | null;
    createdAt?: string | null;
  },
>(current: T | undefined, candidate: T) {
  if (!current) return candidate;

  const currentConfirmed = isConfirmedPaymentSnapshot(current.status, current.returnStatus);
  const candidateConfirmed = isConfirmedPaymentSnapshot(candidate.status, candidate.returnStatus);
  if (candidateConfirmed !== currentConfirmed) return candidateConfirmed ? candidate : current;

  const currentHasProviderPayment = Boolean(String(current.providerPaymentId ?? "").trim());
  const candidateHasProviderPayment = Boolean(String(candidate.providerPaymentId ?? "").trim());
  if (candidateHasProviderPayment !== currentHasProviderPayment) return candidateHasProviderPayment ? candidate : current;

  const currentPaidTime = current.paidAt ? new Date(current.paidAt).getTime() : 0;
  const candidatePaidTime = candidate.paidAt ? new Date(candidate.paidAt).getTime() : 0;
  if (candidatePaidTime !== currentPaidTime) return candidatePaidTime > currentPaidTime ? candidate : current;

  const currentCreatedTime = current.createdAt ? new Date(current.createdAt).getTime() : 0;
  const candidateCreatedTime = candidate.createdAt ? new Date(candidate.createdAt).getTime() : 0;
  return candidateCreatedTime >= currentCreatedTime ? candidate : current;
}

function normalizePlanType(value: unknown) {
  const raw = String(value ?? "basic_free").trim().toLowerCase();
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

function expiryFromPlanBase(planType: string, base: Date, durationDays = 120) {
  if (planType === "featured") return addUtcDays(base, Math.max(1, Math.round(Number(durationDays || 120))));
  if (planType === "monthly") return addUtcCalendarMonth(base);
  return addUtcDays(base, 60);
}

function computeExpiryIso(
  extra: Record<string, unknown>,
  createdAt: Date | string | null | undefined,
  latestPaidAt?: string | null,
) {
  const explicit = String(extra.expirationAt ?? extra.featuredExpiresAt ?? "").trim();
  const planType = normalizePlanType(extra.publicationPlan ?? extra.requestedPlan ?? extra.planType);
  const durationDays = Number(
    extra.planDurationDays ??
    (extra.promoMeta as any)?.durationDays ??
    120
  );
  const paidAt = String(latestPaidAt ?? "").trim();
  if (paidAt) {
    const paymentBase = new Date(paidAt);
    if (!Number.isNaN(paymentBase.getTime())) {
      return expiryFromPlanBase(planType, paymentBase, durationDays).toISOString();
    }
  }
  if (explicit) {
    const parsed = new Date(explicit);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  const approvedAt = String(extra.approvedAt ?? "").trim();
  const base = approvedAt ? new Date(approvedAt) : createdAt ? new Date(createdAt) : null;
  if (!base || Number.isNaN(base.getTime())) return null;
  return expiryFromPlanBase(planType, base, durationDays).toISOString();
}

async function detectServiceSchema(): Promise<ServiceSchema> {
  try {
    const cols = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'travel_services'
    `;
    const names = new Set(cols.map((c) => String(c.column_name)));
    return {
      typeCol: names.has("typeForm") ? "typeForm" : "taxonomyType",
      statusCol: names.has("whatStop") ? "whatStop" : "status",
      searchingCol: "whatSearching",
    };
  } catch {
    return { typeCol: "typeForm", statusCol: "whatStop", searchingCol: "whatSearching" };
  }
}

export async function ensureProviderPortalTables() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS provider_portal_magic_links (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS provider_portal_magic_links_email_idx
    ON provider_portal_magic_links (email, created_at DESC)
  `);
}

export async function portalEmailExists(email: string) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return false;

  const services = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM travel_services WHERE LOWER(email) = $1 LIMIT 1`,
    normalizedEmail,
  );
  if (services.length) return true;

  const publications = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `
      SELECT id
      FROM publications
      WHERE LOWER(COALESCE(fields->>'providerEmail', '')) = $1
      LIMIT 1
    `,
    normalizedEmail,
  );
  return publications.length > 0;
}

export async function getProviderPortalProfileName(email: string) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return "";

  const rows = await prisma.$queryRawUnsafe<Array<{ whatSearching: string | null }>>(
    `
      SELECT ${q("whatSearching")} AS "whatSearching"
      FROM travel_services
      WHERE LOWER(email) = $1
      ORDER BY ${q("createdAt")} DESC
      LIMIT 1
    `,
    normalizedEmail,
  );

  const extra = parseExtraData(rows[0]?.whatSearching);
  return String(extra.name ?? "").trim();
}

export async function createProviderPortalMagicLink(email: string) {
  await ensureProviderPortalTables();
  const normalizedEmail = normalizeEmail(email);
  const recent = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `
      SELECT id
      FROM provider_portal_magic_links
      WHERE email = $1
        AND used_at IS NULL
        AND expires_at > NOW()
        AND created_at > NOW() - INTERVAL '2 minutes'
      LIMIT 1
    `,
    normalizedEmail,
  );
  if (recent.length) {
    return { throttled: true, link: "" };
  }

  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashMagicToken(rawToken);
  const expiresAt = new Date(Date.now() + MAGIC_LINK_MINUTES * 60 * 1000);
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO provider_portal_magic_links (id, email, token_hash, expires_at, created_at, updated_at)
      VALUES ($1, $2, $3, $4::timestamptz, NOW(), NOW())
    `,
    crypto.randomUUID(),
    normalizedEmail,
    tokenHash,
    expiresAt.toISOString(),
  );

  const baseUrl = getFrontendBaseUrl();
  const link = `${baseUrl}/api/provider-portal/verify?token=${encodeURIComponent(rawToken)}`;
  return { throttled: false, link };
}

export async function createProviderPortalResumeMagicLink(input: {
  email: string;
  submissionId: string;
  expiresIn?: jwt.SignOptions["expiresIn"];
}) {
  const magicLink = await createProviderPortalMagicLink(input.email);
  if (!magicLink.link) return magicLink;
  const { token: resumeToken } = createProviderPortalResumeToken({
    email: input.email,
    submissionId: input.submissionId,
    expiresIn: input.expiresIn,
  });
  const resumeUrl = new URL(magicLink.link);
  resumeUrl.searchParams.set("resume", resumeToken);
  return {
    ...magicLink,
    link: resumeUrl.toString(),
  };
}

export function createProviderPortalResumeToken(input: {
  email: string;
  submissionId: string;
  expiresIn?: jwt.SignOptions["expiresIn"];
}) {
  const normalizedEmail = normalizeEmail(input.email);
  const submissionId = String(input.submissionId ?? "").trim();
  const token = jwt.sign(
    {
      email: normalizedEmail,
      submissionId,
      action: "resume_submission",
    },
    getPortalSecret(),
    { expiresIn: input.expiresIn ?? "7d" },
  );
  const decoded = jwt.decode(token) as PortalResumePayload | null;
  return {
    token,
    payload: decoded,
  };
}

export function verifyProviderPortalResumeToken(token: string) {
  try {
    const payload = jwt.verify(token, getPortalSecret()) as PortalResumePayload;
    if (
      !payload ||
      payload.action !== "resume_submission" ||
      !normalizeEmail(payload.email) ||
      !String(payload.submissionId ?? "").trim() ||
      !Number.isFinite(Number(payload.exp))
    ) {
      return null;
    }
    return {
      ...payload,
      email: normalizeEmail(payload.email),
      submissionId: String(payload.submissionId ?? "").trim(),
      action: "resume_submission" as const,
    };
  } catch {
    return null;
  }
}

export async function consumeProviderPortalMagicLink(rawToken: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(rawToken)) return null;
  await ensureProviderPortalTables();
  const tokenHash = hashMagicToken(rawToken);
  const rows = await prisma.$queryRaw<Array<{ email: string }>>`
    UPDATE provider_portal_magic_links SET used_at = NOW(), updated_at = NOW()
    WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > NOW()
    RETURNING email
  `;
  return rows[0] ? normalizeEmail(rows[0].email) : null;
}

export function signProviderPortalSession(email: string) {
  return jwt.sign({ email: normalizeEmail(email), kind: "provider-portal" } satisfies PortalCookiePayload, getPortalSecret(), {
    expiresIn: `${SESSION_DAYS}d`,
  });
}

export function verifyProviderPortalSession(token: string) {
  try {
    const payload = jwt.verify(token, getPortalSecret(), { algorithms: ["HS256"] });
    if (typeof payload !== "object" || payload.kind !== "provider-portal" || typeof payload.email !== "string" || !normalizeEmail(payload.email)) return null;
    return { kind: "provider-portal", email: normalizeEmail(payload.email) } satisfies PortalCookiePayload;
  } catch {
    return null;
  }
}

export async function getProviderPortalSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PORTAL_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifyProviderPortalSession(token);
}

export function getProviderPortalCookieName() {
  return PORTAL_COOKIE_NAME;
}

export function getProviderPortalCookieOptions() {
  return getPortalCookieOptions();
}

export async function getProviderPortalDashboard(email: string) {
  const normalizedEmail = normalizeEmail(email);
  const schema = await detectServiceSchema();
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `
      SELECT
        id,
        email,
        ${q(schema.typeCol)} AS "taxonomyType",
        ${q(schema.statusCol)} AS "status",
        ${q(schema.searchingCol)} AS "whatSearching",
        country,
        ${q("destinationCountry")} AS "destinationCountry",
        category,
        ${q("createdAt")} AS "createdAt",
        ${q("updatedAt")} AS "updatedAt"
      FROM travel_services
      WHERE LOWER(email) = $1
      ORDER BY ${q("createdAt")} DESC
      LIMIT 500
    `,
    normalizedEmail,
  );

  const publications = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `
      SELECT
        id,
        title,
        description,
        category,
        subcategory,
        "publisherName",
        status,
        featured,
        country,
        "headquarterCountry",
        city,
        price,
        currency,
        languages,
        images,
        website,
        "socialLinks",
        expiration,
        fields,
        ${q("createdAt")} AS "createdAt",
        ${q("updatedAt")} AS "updatedAt"
      FROM publications
      WHERE LOWER(COALESCE(fields->>'providerEmail', '')) = $1
      ORDER BY ${q("createdAt")} DESC
      LIMIT 500
    `,
    normalizedEmail,
  );

  const serviceIds = Array.from(
    new Set(
      rows.flatMap((row) => {
        const rowId = String(row.id ?? "").trim();
        const extra = parseExtraData(row.whatSearching);
        const sourceServiceId = String(extra.sourceServiceId ?? "").trim();
        return [rowId, sourceServiceId].filter(Boolean);
      }),
    ),
  );
  const latestPaidPaymentsByServiceId = new Map<string, string>();
  const latestPaymentSnapshotByServiceId = new Map<string, { status: string; returnStatus: string; paidAt: string | null; providerPaymentId: string | null; createdAt: string | null }>();
  const latestProviderPaymentIdByServiceId = new Map<string, string>();
  if (serviceIds.length) {
    try {
      const paymentRows = await prisma.$queryRawUnsafe<Array<{ service_id: string; source_service_id: string | null; paid_at: Date | string | null }>>(
        `
          SELECT service_id, source_service_id, paid_at
          FROM travel_service_payments
          WHERE (service_id = ANY($1::text[]) OR source_service_id = ANY($1::text[]))
            AND status = 'paid'
            AND paid_at IS NOT NULL
          ORDER BY created_at DESC, paid_at DESC
        `,
        serviceIds,
      );
      paymentRows.forEach((row) => {
        const paidAt = row.paid_at ? new Date(row.paid_at).toISOString() : "";
        if (!paidAt) return;
        [row.service_id, row.source_service_id].forEach((candidate) => {
          const serviceId = String(candidate ?? "").trim();
          if (serviceId && !latestPaidPaymentsByServiceId.has(serviceId)) {
            latestPaidPaymentsByServiceId.set(serviceId, paidAt);
          }
        });
      });
    } catch {
      // Si la tabla de pagos todavia no existe en un entorno antiguo,
      // el portal sigue funcionando con la fecha almacenada en la solicitud.
    }
    try {
      const latestPaymentRows = await prisma.$queryRawUnsafe<Array<{
        service_id: string;
        source_service_id: string | null;
        status: string | null;
        return_status: string | null;
        paid_at: Date | string | null;
        created_at: Date | string | null;
        provider_payment_id: string | null;
        raw: unknown;
      }>>(
        `
          SELECT service_id, source_service_id, status, return_status, paid_at, created_at, provider_payment_id, raw
          FROM travel_service_payments
          WHERE (service_id = ANY($1::text[]) OR source_service_id = ANY($1::text[]))
          ORDER BY created_at DESC
        `,
        serviceIds,
      );
      latestPaymentRows.forEach((row) => {
        const snapshot = {
          status: String(row.status ?? "").trim(),
          returnStatus: String(row.return_status ?? "").trim(),
          paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
          createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
          providerPaymentId: extractProviderPaymentId({
            provider_payment_id: row.provider_payment_id,
            raw: row.raw,
          }) || null,
        };
        [row.service_id, row.source_service_id].forEach((candidate) => {
          const serviceId = String(candidate ?? "").trim();
          if (serviceId) {
            const currentSnapshot = latestPaymentSnapshotByServiceId.get(serviceId);
            latestPaymentSnapshotByServiceId.set(serviceId, chooseBetterPaymentSnapshot(currentSnapshot, snapshot));
            if (snapshot.providerPaymentId && !latestProviderPaymentIdByServiceId.has(serviceId)) {
              latestProviderPaymentIdByServiceId.set(serviceId, snapshot.providerPaymentId);
            }
          }
        });
      });
    } catch {
      // Entornos sin tabla de pagos o esquemas viejos siguen usando el snapshot del JSON.
    }
  }

  const submissionItems = rows.map((row) => {
    const extra = parseExtraData(row.whatSearching);
    const planType = normalizePlanType(extra.publicationPlan ?? extra.requestedPlan ?? extra.planType);
    const createdAt = row.createdAt ? new Date(String(row.createdAt)).toISOString() : null;
    const rowId = String(row.id ?? "");
    const sourceServiceId = String(extra.sourceServiceId ?? "").trim();
    const latestPayment =
      latestPaymentSnapshotByServiceId.get(rowId) ??
      (sourceServiceId ? latestPaymentSnapshotByServiceId.get(sourceServiceId) : undefined);
    const latestProviderPaymentId =
      latestProviderPaymentIdByServiceId.get(rowId) ??
      (sourceServiceId ? latestProviderPaymentIdByServiceId.get(sourceServiceId) : undefined);
    const latestPaidAt =
      latestPaidPaymentsByServiceId.get(rowId) ??
      (sourceServiceId ? latestPaidPaymentsByServiceId.get(sourceServiceId) ?? null : null);
    const expiryIso = computeExpiryIso(extra, createdAt, latestPaidAt ?? null);
    return {
      id: rowId,
      email: String(row.email ?? normalizedEmail),
      taxonomyType: String(row.taxonomyType ?? ""),
      status: String(row.status ?? ""),
      statusReason: String(extra.statusReason ?? ""),
      statusUpdatedAt: String(extra.statusUpdatedAt ?? ""),
      refundStatus: String(extra.refundStatus ?? ""),
      refundRequestedAt: String(extra.refundRequestedAt ?? ""),
      refundReviewedAt: String(extra.refundReviewedAt ?? ""),
      refundApprovedAt: String(extra.refundApprovedAt ?? ""),
      refundRejectedAt: String(extra.refundRejectedAt ?? ""),
      refundProcessingAt: String(extra.refundProcessingAt ?? ""),
      refundedAt: String(extra.refundedAt ?? ""),
      refundFailedAt: String(extra.refundFailedAt ?? ""),
      refundReason: String(extra.refundReason ?? ""),
      refundAdminReason: String(extra.refundAdminReason ?? ""),
      refundAmount: extra.refundAmount ?? null,
      refundCurrency: String(extra.refundCurrency ?? ""),
      refundProviderReference: String(extra.refundProviderReference ?? ""),
      createdAt,
      updatedAt: row.updatedAt ? new Date(String(row.updatedAt)).toISOString() : null,
      country: String(row.country ?? ""),
      destinationCountry: String(row.destinationCountry ?? ""),
      profileName: String(extra.name ?? ""),
      planType,
      paymentStatus: String(latestPayment?.status ?? extra.paymentStatus ?? ""),
      paymentReturnStatus: String(latestPayment?.returnStatus ?? extra.paymentReturnStatus ?? ""),
      providerPaymentId: String(latestProviderPaymentId ?? latestPayment?.providerPaymentId ?? extra.providerPaymentId ?? ""),
      paymentType: String(extra.paymentType ?? ""),
      monthlyAutoRenew:
        extra.monthlyAutoRenew !== false &&
        String(extra.monthlySubscriptionStatus ?? "").trim().toLowerCase() !== "cancelled",
      monthlySubscriptionStatus: String(extra.monthlySubscriptionStatus ?? ""),
      monthlySubscriptionCancelledAt: String(extra.monthlySubscriptionCancelledAt ?? ""),
      approvedAt: String(extra.approvedAt ?? ""),
      expirationAt: expiryIso,
      category: Array.isArray(extra.category) ? extra.category : [],
      submittedViaPortal: Boolean(extra.submittedViaPortal),
      requestKind: String(extra.requestKind ?? ""),
      previousPlan: String(extra.previousPlan ?? ""),
      requestedPlan: String(extra.requestedPlan ?? ""),
      sourceServiceId,
      whatSearchingRaw: String(row.whatSearching ?? ""),
      draftData: extra,
    };
  });

  const approvedLikeStatuses = new Set(["aprobado", "approved", "active", "activo", "paid"]);
  const approvedSubmissionItems = submissionItems
    .filter((item) => approvedLikeStatuses.has(String(item.status ?? "").trim().toLowerCase()))
    .sort((a, b) => {
      const aTime = new Date(a.updatedAt ?? a.approvedAt ?? a.createdAt ?? 0).getTime();
      const bTime = new Date(b.updatedAt ?? b.approvedAt ?? b.createdAt ?? 0).getTime();
      return bTime - aTime;
    });

  const publicationItems = publications.map((row) => {
    const fields =
      row.fields && typeof row.fields === "object"
        ? (row.fields as Record<string, unknown>)
        : parseExtraData(row.fields);
    const publicationCreatedAt = row.createdAt ? new Date(String(row.createdAt)).toISOString() : null;
    const publicationUpdatedAt = row.updatedAt ? new Date(String(row.updatedAt)).toISOString() : null;
    const publicationTime = new Date(publicationUpdatedAt ?? publicationCreatedAt ?? 0).getTime();
    const explicitSourceServiceId = String(fields.sourceServiceId ?? "").trim();
    const matchedSubmission =
      approvedSubmissionItems.find((item) => item.id === explicitSourceServiceId || item.sourceServiceId === explicitSourceServiceId) ??
      approvedSubmissionItems
        .slice()
        .sort((a, b) => {
          const aTime = new Date(a.updatedAt ?? a.approvedAt ?? a.createdAt ?? 0).getTime();
          const bTime = new Date(b.updatedAt ?? b.approvedAt ?? b.createdAt ?? 0).getTime();
          const aDistance = Math.abs(publicationTime - aTime);
          const bDistance = Math.abs(publicationTime - bTime);
          return aDistance - bDistance;
        })[0] ??
      null;
    const matchedDraft = matchedSubmission?.draftData && typeof matchedSubmission.draftData === "object"
      ? (matchedSubmission.draftData as Record<string, unknown>)
      : {};
    const explicitPlanCandidate = String(
      fields.publicationPlan ??
      fields.planType ??
      fields.requestedPlan ??
      "",
    ).trim();
    const inferredPlanCandidate =
      explicitPlanCandidate ||
      String(
        matchedDraft.requestedPlan ??
        matchedDraft.publicationPlan ??
        matchedSubmission?.requestedPlan ??
        matchedSubmission?.planType ??
        (row.featured ? "featured" : "basic_free"),
      ).trim();
    const derivedPlanType = normalizePlanType(
      inferredPlanCandidate,
    );

    return {
      id: String(row.id ?? ""),
      title: String(row.title ?? ""),
      description: String(row.description ?? ""),
      category: String(row.category ?? ""),
      subcategory: String(row.subcategory ?? ""),
      status: String(row.status ?? ""),
      featured: Boolean(row.featured),
      country: String(row.country ?? ""),
      headquarterCountry: String(row.headquarterCountry ?? ""),
      city: String(row.city ?? ""),
      price: String(row.price ?? ""),
      currency: String(row.currency ?? ""),
      languages: Array.isArray(row.languages) ? row.languages : [],
      images: Array.isArray(row.images) ? row.images : [],
      website: String(row.website ?? ""),
      socialLinks: Array.isArray(row.socialLinks) ? row.socialLinks : [],
      createdAt: publicationCreatedAt,
      updatedAt: publicationUpdatedAt,
      expiration: row.expiration ? new Date(String(row.expiration)).toISOString() : null,
      providerEmail: String(fields.providerEmail ?? normalizedEmail),
      providerName: String(row.publisherName ?? fields.publisherName ?? matchedSubmission?.profileName ?? matchedDraft.name ?? "").trim(),
      planType: derivedPlanType,
      sourceServiceId: explicitSourceServiceId || String(matchedSubmission?.id ?? ""),
      requestKind: String(fields.requestKind ?? matchedSubmission?.requestKind ?? matchedDraft.requestKind ?? ""),
      previousPlan: String(fields.previousPlan ?? matchedSubmission?.previousPlan ?? matchedDraft.previousPlan ?? ""),
      requestedPlan: String(fields.requestedPlan ?? matchedSubmission?.requestedPlan ?? matchedDraft.requestedPlan ?? ""),
      relatedSubmissionId: String(matchedSubmission?.id ?? ""),
      relatedProfileName: String(matchedSubmission?.profileName ?? matchedDraft.name ?? "").trim(),
      monthlyAutoRenew:
        matchedSubmission?.monthlyAutoRenew ??
        (
          matchedDraft.monthlyAutoRenew !== false &&
          String(matchedDraft.monthlySubscriptionStatus ?? "").trim().toLowerCase() !== "cancelled"
        ),
      monthlySubscriptionStatus: String(
        matchedSubmission?.monthlySubscriptionStatus ??
        matchedDraft.monthlySubscriptionStatus ??
        "",
      ),
      monthlySubscriptionCancelledAt: String(
        matchedSubmission?.monthlySubscriptionCancelledAt ??
        matchedDraft.monthlySubscriptionCancelledAt ??
        "",
      ),
      fields,
    };
  });

  const stats = {
    submissions: submissionItems.length,
    publications: publicationItems.length,
    pending: submissionItems.filter((item) => String(item.status).toLowerCase() === "pendiente").length,
    approved: submissionItems.filter((item) => ["aprobado", "approved", "active"].includes(String(item.status).toLowerCase())).length,
    freePlan: submissionItems.filter((item) => item.planType === "basic_free").length,
    featuredPlan: submissionItems.filter((item) => item.planType === "featured").length,
    monthlyPlan: submissionItems.filter((item) => item.planType === "monthly").length,
  };

  return {
    email: normalizedEmail,
    stats,
    submissions: submissionItems,
    publications: publicationItems,
  };
}
