import { prisma } from "@/app/lib/prisma";

const q = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

export type DashboardServiceHistoryInput = {
  sourceId: string;
  taxonomyType?: string | null;
  lifecycleStatus?: string | null;
  isDeleted?: boolean;
  country?: string | null;
  destinationCountry?: string | null;
  headquarterCountry?: string | null;
  publicationPlan?: string | null;
  categoryData?: unknown;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
  deletedAt?: string | Date | null;
};

export type DashboardPublicationHistoryInput = {
  sourceId: string;
  status?: string | null;
  isDeleted?: boolean;
  featured?: boolean;
  price?: string | null;
  country?: string | null;
  headquarterCountry?: string | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
  deletedAt?: string | Date | null;
};

type TravelServiceSchema = {
  typeCol: "typeForm" | "taxonomyType";
  statusCol: "whatStop" | "status";
  searchingCol: "whatSearching";
};

function toIso(value: string | Date | null | undefined, fallback = new Date()) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return fallback.toISOString();
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {}
  return {};
}

function parseJsonValue(value: unknown): unknown {
  if (value == null) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return value;
  }
}

function extractStringValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => extractStringValues(item)).filter(Boolean);
  }
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>)
      .flatMap((item) => extractStringValues(item))
      .filter(Boolean);
  }
  const clean = normalizeText(value);
  return clean ? [clean] : [];
}

export async function ensureDashboardHistoryTables() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS dashboard_service_history (
      source_id TEXT PRIMARY KEY,
      taxonomy_type TEXT,
      lifecycle_status TEXT,
      is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
      country TEXT,
      destination_country TEXT,
      headquarter_country TEXT,
      publication_plan TEXT,
      category_data TEXT,
      created_at_original TIMESTAMP NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL
    )
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS dashboard_publication_history (
      source_id TEXT PRIMARY KEY,
      publication_status TEXT,
      is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
      featured BOOLEAN NOT NULL DEFAULT FALSE,
      price TEXT,
      country TEXT,
      headquarter_country TEXT,
      created_at_original TIMESTAMP NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL
    )
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS dashboard_passport_selections (
      id TEXT PRIMARY KEY,
      country TEXT NOT NULL,
      source TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS dashboard_destination_searches (
      id TEXT PRIMARY KEY,
      passport_country TEXT,
      destination_country TEXT NOT NULL,
      category TEXT,
      source TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function detectTravelServiceSchema(): Promise<TravelServiceSchema> {
  try {
    const cols = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'travel_services'
    `;
    const names = new Set(cols.map((entry) => String(entry.column_name)));
    return {
      typeCol: names.has("typeForm") ? "typeForm" : "taxonomyType",
      statusCol: names.has("whatStop") ? "whatStop" : "status",
      searchingCol: "whatSearching",
    };
  } catch {
    return { typeCol: "typeForm", statusCol: "whatStop", searchingCol: "whatSearching" };
  }
}

export async function recordPassportSelection(country: string, source = "ui") {
  const cleanCountry = normalizeText(country);
  if (!cleanCountry) return;
  await ensureDashboardHistoryTables();
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO dashboard_passport_selections (id, country, source, created_at)
      VALUES ($1, $2, $3, CAST($4 AS TIMESTAMP))
    `,
    crypto.randomUUID(),
    cleanCountry,
    normalizeText(source) || "ui",
    new Date().toISOString()
  );
}

export async function recordDestinationSearch(input: {
  destinationCountry: string;
  passportCountry?: string | null;
  category?: string | null;
  source?: string | null;
}) {
  const destinationCountry = normalizeText(input.destinationCountry);
  if (!destinationCountry) return;
  await ensureDashboardHistoryTables();
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO dashboard_destination_searches (id, passport_country, destination_country, category, source, created_at)
      VALUES ($1, $2, $3, $4, $5, CAST($6 AS TIMESTAMP))
    `,
    crypto.randomUUID(),
    normalizeText(input.passportCountry),
    destinationCountry,
    normalizeText(input.category),
    normalizeText(input.source) || "search",
    new Date().toISOString()
  );
}

export async function upsertDashboardServiceHistory(input: DashboardServiceHistoryInput) {
  if (!normalizeText(input.sourceId)) return;
  await ensureDashboardHistoryTables();
  const now = new Date();
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO dashboard_service_history (
        source_id,
        taxonomy_type,
        lifecycle_status,
        is_deleted,
        country,
        destination_country,
        headquarter_country,
        publication_plan,
        category_data,
        created_at_original,
        updated_at,
        deleted_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CAST($10 AS TIMESTAMP), CAST($11 AS TIMESTAMP), CAST($12 AS TIMESTAMP))
      ON CONFLICT (source_id) DO UPDATE SET
        taxonomy_type = EXCLUDED.taxonomy_type,
        lifecycle_status = EXCLUDED.lifecycle_status,
        is_deleted = EXCLUDED.is_deleted,
        country = EXCLUDED.country,
        destination_country = EXCLUDED.destination_country,
        headquarter_country = EXCLUDED.headquarter_country,
        publication_plan = EXCLUDED.publication_plan,
        category_data = EXCLUDED.category_data,
        updated_at = EXCLUDED.updated_at,
        deleted_at = EXCLUDED.deleted_at
      WHERE dashboard_service_history.updated_at <= EXCLUDED.updated_at
    `,
    normalizeText(input.sourceId),
    normalizeText(input.taxonomyType),
    normalizeText(input.lifecycleStatus),
    Boolean(input.isDeleted),
    normalizeText(input.country),
    normalizeText(input.destinationCountry),
    normalizeText(input.headquarterCountry),
    normalizeText(input.publicationPlan),
    JSON.stringify(input.categoryData ?? null),
    toIso(input.createdAt, now),
    toIso(input.updatedAt, now),
    input.deletedAt ? toIso(input.deletedAt, now) : input.isDeleted ? now.toISOString() : null
  );
}

export async function upsertDashboardPublicationHistory(input: DashboardPublicationHistoryInput) {
  if (!normalizeText(input.sourceId)) return;
  await ensureDashboardHistoryTables();
  const now = new Date();
  await prisma.$executeRawUnsafe(
    `
      INSERT INTO dashboard_publication_history (
        source_id,
        publication_status,
        is_deleted,
        featured,
        price,
        country,
        headquarter_country,
        created_at_original,
        updated_at,
        deleted_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, CAST($8 AS TIMESTAMP), CAST($9 AS TIMESTAMP), CAST($10 AS TIMESTAMP))
      ON CONFLICT (source_id) DO UPDATE SET
        publication_status = EXCLUDED.publication_status,
        is_deleted = EXCLUDED.is_deleted,
        featured = EXCLUDED.featured,
        price = EXCLUDED.price,
        country = EXCLUDED.country,
        headquarter_country = EXCLUDED.headquarter_country,
        updated_at = EXCLUDED.updated_at,
        deleted_at = EXCLUDED.deleted_at
      WHERE dashboard_publication_history.updated_at <= EXCLUDED.updated_at
    `,
    normalizeText(input.sourceId),
    normalizeText(input.status),
    Boolean(input.isDeleted),
    Boolean(input.featured),
    normalizeText(input.price),
    normalizeText(input.country),
    normalizeText(input.headquarterCountry),
    toIso(input.createdAt, now),
    toIso(input.updatedAt, now),
    input.deletedAt ? toIso(input.deletedAt, now) : input.isDeleted ? now.toISOString() : null
  );
}

export async function getTravelServiceHistorySourceById(id: string) {
  const serviceId = normalizeText(id);
  if (!serviceId) return null;
  const schema = await detectTravelServiceSchema();
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `
      SELECT
        id,
        ${q(schema.typeCol)} as "taxonomyType",
        country,
        ${q("destinationCountry")} as "destinationCountry",
        ${q(schema.statusCol)} as "status",
        ${q(schema.searchingCol)} as "whatSearching",
        ${q("createdAt")} as "createdAt",
        ${q("updatedAt")} as "updatedAt"
      FROM ${q("travel_services")}
      WHERE id = $1
      LIMIT 1
    `,
    serviceId
  );
  const row = rows[0];
  if (!row) return null;
  const extra = parseJsonObject(row.whatSearching);
  return {
    sourceId: String(row.id ?? ""),
    taxonomyType: normalizeText(row.taxonomyType),
    lifecycleStatus: normalizeText(row.status),
    country: normalizeText(row.country),
    destinationCountry: normalizeText(row.destinationCountry),
    headquarterCountry: normalizeText(extra.headquarterCountry ?? row.destinationCountry),
    publicationPlan: normalizeText(extra.publicationPlan) || "basic_free",
    categoryData: extra.category ?? null,
    createdAt: row.createdAt ? String(row.createdAt) : null,
    updatedAt: row.updatedAt ? String(row.updatedAt) : null,
  };
}

export async function backfillDashboardHistory() {
  await ensureDashboardHistoryTables();

  // Only backfill missing or newer live rows. Never rewrite the whole history on reads.
  const publications = await prisma.$queryRaw<Array<{id:string;status:string;featured:boolean;price:string|null;country:string|null;headquarterCountry:string|null;createdAt:Date;updatedAt:Date}>>`
    SELECT p.id,p.status,p.featured,p.price,p.country,p."headquarterCountry",p."createdAt",p."updatedAt"
    FROM publications p LEFT JOIN dashboard_publication_history h ON h.source_id=p.id
    WHERE h.source_id IS NULL OR h.updated_at < p."updatedAt"
    ORDER BY p."updatedAt" ASC LIMIT 1000
  `;

  for (const publication of publications) {
    try {
      await upsertDashboardPublicationHistory({
        sourceId: publication.id,
        status: publication.status,
        isDeleted: false,
        featured: publication.featured,
        price: publication.price,
        country: publication.country,
        headquarterCountry: publication.headquarterCountry,
        createdAt: publication.createdAt,
        updatedAt: publication.updatedAt,
      });
    } catch (error) {
      console.error("[dashboard-history] No se pudo backfillear publicación", publication.id, error);
    }
  }

  const schema = await detectTravelServiceSchema();
  const services = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `
      SELECT
        id,
        ${q(schema.typeCol)} as "taxonomyType",
        country,
        ${q("destinationCountry")} as "destinationCountry",
        ${q(schema.statusCol)} as "status",
        ${q(schema.searchingCol)} as "whatSearching",
        ${q("createdAt")} as "createdAt",
        ${q("updatedAt")} as "updatedAt"
      FROM ${q("travel_services")}
      WHERE NOT EXISTS (SELECT 1 FROM dashboard_service_history h WHERE h.source_id = travel_services.id AND h.updated_at >= travel_services."updatedAt")
      ORDER BY "updatedAt" ASC LIMIT 1000
    `
  );

  for (const service of services) {
    try {
      const extra = parseJsonObject(service.whatSearching);
      const isArchived = extra.adminArchived === true || normalizeText(extra.adminArchivedAt) !== "";
      const archivedAt = normalizeText(extra.deletedAt ?? extra.adminArchivedAt);
      await upsertDashboardServiceHistory({
        sourceId: String(service.id ?? ""),
        taxonomyType: normalizeText(service.taxonomyType),
        lifecycleStatus: normalizeText(service.status),
        isDeleted: isArchived,
        country: normalizeText(service.country),
        destinationCountry: normalizeText(service.destinationCountry),
        headquarterCountry: normalizeText(extra.headquarterCountry ?? service.destinationCountry),
        publicationPlan: normalizeText(extra.publicationPlan) || "basic_free",
        categoryData: extra.category ?? null,
        createdAt: service.createdAt ? String(service.createdAt) : null,
        updatedAt: service.updatedAt ? String(service.updatedAt) : null,
        deletedAt: archivedAt || null,
      });
    } catch (error) {
      console.error("[dashboard-history] No se pudo backfillear travel service", service.id, error);
    }
  }
}

export async function getDashboardHistoryPayload() {
  await backfillDashboardHistory();

  const [serviceHistory, publicationHistory, passportSelections, destinationSearches] = await Promise.all([
    prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT source_id, taxonomy_type, lifecycle_status, is_deleted, country, destination_country, headquarter_country, publication_plan, category_data, created_at_original, updated_at, deleted_at
      FROM dashboard_service_history
    `),
    prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT source_id, publication_status, is_deleted, featured, price, country, headquarter_country, created_at_original, updated_at, deleted_at
      FROM dashboard_publication_history
    `),
    prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT id, country, source, created_at
      FROM dashboard_passport_selections
      ORDER BY created_at DESC
      LIMIT 20000
    `),
    prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(`
      SELECT id, passport_country, destination_country, category, source, created_at
      FROM dashboard_destination_searches
      ORDER BY created_at DESC
      LIMIT 20000
    `),
  ]);

  return {
    serviceHistory: serviceHistory.map((entry) => ({
      sourceId: normalizeText(entry.source_id),
      taxonomyType: normalizeText(entry.taxonomy_type),
      lifecycleStatus: normalizeText(entry.lifecycle_status),
      isDeleted: Boolean(entry.is_deleted),
      country: normalizeText(entry.country),
      destinationCountry: normalizeText(entry.destination_country),
      headquarterCountry: normalizeText(entry.headquarter_country),
      publicationPlan: normalizeText(entry.publication_plan),
      categories: (() => {
        const raw = parseJsonValue(entry.category_data);
        return Array.from(new Set(extractStringValues(raw)));
      })(),
      createdAt: entry.created_at_original ? String(entry.created_at_original) : "",
      updatedAt: entry.updated_at ? String(entry.updated_at) : "",
      deletedAt: entry.deleted_at ? String(entry.deleted_at) : "",
    })),
    publicationHistory: publicationHistory.map((entry) => ({
      sourceId: normalizeText(entry.source_id),
      status: normalizeText(entry.publication_status),
      isDeleted: Boolean(entry.is_deleted),
      featured: Boolean(entry.featured),
      price: normalizeText(entry.price),
      country: normalizeText(entry.country),
      headquarterCountry: normalizeText(entry.headquarter_country),
      createdAt: entry.created_at_original ? String(entry.created_at_original) : "",
      updatedAt: entry.updated_at ? String(entry.updated_at) : "",
      deletedAt: entry.deleted_at ? String(entry.deleted_at) : "",
    })),
    passportSelections: passportSelections.map((entry) => ({
      id: normalizeText(entry.id),
      country: normalizeText(entry.country),
      source: normalizeText(entry.source),
      createdAt: entry.created_at ? String(entry.created_at) : "",
    })),
    destinationSearches: destinationSearches.map((entry) => ({
      id: normalizeText(entry.id),
      passportCountry: normalizeText(entry.passport_country),
      destinationCountry: normalizeText(entry.destination_country),
      category: normalizeText(entry.category),
      source: normalizeText(entry.source),
      createdAt: entry.created_at ? String(entry.created_at) : "",
    })),
  };
}
