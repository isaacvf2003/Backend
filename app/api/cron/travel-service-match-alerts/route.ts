import { deliverMailEvent } from "@/app/api/_lib/mailDelivery";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { sendTravelInterestMatchesEmail } from "@/app/api/_lib/adminMail";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function normalize(value: unknown) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[,\-/_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseJsonObject(value: unknown): Record<string, any> {
  try {
    const parsed = JSON.parse(String(value ?? "{}"));
    if (parsed && typeof parsed === "object") return parsed as Record<string, any>;
  } catch {}
  return {};
}

function parseArrayValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? "").trim()).filter(Boolean);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map((entry) => String(entry ?? "").trim()).filter(Boolean);
    } catch {}
    return trimmed.split(",").map((entry) => entry.trim()).filter(Boolean);
  }
  return [];
}

function getBaseUrl(req: Request) {
  const envBase = String(
    process.env.FRONTEND_URL ??
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "",
  ).trim();
  if (envBase) return envBase.replace(/\/$/, "");
  return "https://www.travelgrin.com";
}

function safeAbsoluteUrl(baseUrl: string, rawPath: string) {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${baseUrl}${normalized}`;
}

function isHomeHowPublication(publication: any) {
  return normalize(publication?.category) === "home how it works";
}

function fuzzyIncludes(haystack: string, needleRaw: string) {
  const needle = normalize(needleRaw);
  if (!needle) return true;
  const text = normalize(haystack);
  return text.includes(needle);
}

function publicationAllowsPassport(publication: any, passportCountry: string) {
  if (!passportCountry || publication?.primaryGroupKey === "prestacion") return true;
  const fields = (publication?.fields ?? {}) as Record<string, any>;
  const mode = String(fields.receivingCountriesMode ?? "all").toLowerCase();
  const receivingCountries = Array.isArray(fields.receivingCountries)
    ? fields.receivingCountries.map((entry: any) => normalize(entry)).filter(Boolean)
    : [];
  const target = normalize(passportCountry);
  if (mode === "only" && receivingCountries.length) return receivingCountries.includes(target);
  if (mode === "except" && receivingCountries.length) return !receivingCountries.includes(target);
  return true;
}

function publicationMatchesDestination(publication: any, destinationCountry: string) {
  if (!destinationCountry) return true;
  const target = normalize(destinationCountry);
  const fields = (publication?.fields ?? {}) as Record<string, any>;
  const destinations = Array.isArray(fields.destinationCountries)
    ? fields.destinationCountries.map((entry: any) => normalize(entry)).filter(Boolean)
    : [];
  const travelCountries = Array.isArray(fields.travelDestinations)
    ? fields.travelDestinations.map((entry: any) => normalize(entry?.country)).filter(Boolean)
    : [];
  return (
    normalize(publication?.country) === target ||
    destinations.includes(target) ||
    travelCountries.includes(target)
  );
}

function publicationMatchValues(publication: any) {
  const fields = (publication?.fields ?? {}) as Record<string, any>;
  const values = new Set<string>();
  const add = (value: unknown) => {
    const normalized = normalize(value);
    if (normalized) values.add(normalized);
  };
  add(publication?.category);
  add(publication?.subcategory);
  parseArrayValues(fields.categorySelections).forEach(add);
  parseArrayValues(fields.subcategorySelections).forEach(add);
  parseArrayValues(fields.prestaciones).forEach(add);
  (publication?.filterOptions ?? []).forEach((entry: any) => {
    add(entry?.filterOption?.label);
    add(entry?.filterOption?.value);
  });
  return values;
}

function publicationMatchesCategories(publication: any, selectedCategories: string[]) {
  if (!selectedCategories.length) return true;
  const values = publicationMatchValues(publication);
  return selectedCategories.some((entry) => values.has(normalize(entry)));
}

function buildMoreUrl(params: {
  baseUrl: string;
  searchUrl?: string;
  category?: string;
  destinationCountry?: string;
  passportCountry?: string;
}) {
  if (params.searchUrl) return safeAbsoluteUrl(params.baseUrl, params.searchUrl);

  const url = new URL(`${params.baseUrl}/buscar`);
  if (params.category) url.searchParams.set("category", params.category);
  if (params.destinationCountry) url.searchParams.set("destinationCountry", params.destinationCountry);
  if (params.passportCountry) url.searchParams.set("country", params.passportCountry);
  return url.toString();
}

export async function GET(req: Request) {
  try {
    const cronSecret = String(process.env.CRON_SECRET ?? "").trim();
    if (!cronSecret) return NextResponse.json({ ok: false, error: "Tarea programada no configurada." }, { status: 503 });
    {
      const auth = String(req.headers.get("authorization") ?? "");
      const vercelToken = String(req.headers.get("x-vercel-cron-auth-token") ?? "");
      const ok = auth === `Bearer ${cronSecret}` || vercelToken === cronSecret;
      if (!ok) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const baseUrl = getBaseUrl(req);
    if (!baseUrl) return NextResponse.json({ ok: false, error: "Missing frontend base URL" }, { status: 500 });

    const [services, publications] = await Promise.all([
      prisma.$queryRawUnsafe<Array<{
        id: string;
        email: string | null;
        country: string | null;
        "destinationCountry": string | null;
        category: unknown;
        "whatSearching": string | null;
        "createdAt": Date;
        taxonomyType: string | null;
      }>>(
        `SELECT id, email, country, "destinationCountry", category, "whatSearching", "createdAt", "typeForm" as "taxonomyType" FROM travel_services ORDER BY "createdAt" DESC LIMIT 2000`
      ),
      prisma.publication.findMany({
        where: { status: "active" },
        orderBy: [{ featured: "desc" }, { createdAt: "desc" }],
        include: {
          filterOptions: {
            include: {
              filterOption: true,
            },
          },
        },
      }),
    ]);

    const activePublications = publications.filter((publication: any) => {
      if (isHomeHowPublication(publication)) return false;
      const expiration = publication?.expiration ? new Date(publication.expiration) : null;
      if (expiration && !Number.isNaN(expiration.getTime()) && expiration.getTime() < Date.now()) return false;
      return true;
    });

    let scanned = 0;
    let sent = 0;

    for (const service of services) {
      if (normalize(service.taxonomyType) !== "demandante") continue;

      scanned += 1;
      const email = String(service.email ?? "").trim().toLowerCase();
      if (!email) continue;

      const extra = parseJsonObject(service.whatSearching);
      if (extra.matchAlertEnabled !== true) continue;

      const selectedCategories = Array.from(
        new Set([
          ...parseArrayValues(extra.category),
          ...parseArrayValues(service.category),
        ].map((entry) => String(entry ?? "").trim()).filter(Boolean))
      );
      const passportCountry = String(service.country ?? extra.country ?? "").trim();
      const destinationCountry = String(service.destinationCountry ?? extra.destinationCountry ?? "").trim();
      const searchUrl = String(extra.matchAlertSearchUrl ?? "").trim();
      const locale = String(extra.locale ?? "es");
      const queryText = String(extra.whatSearching ?? "").trim();
      const sentPublicationIds = new Set(
        Array.isArray(extra.matchAlertSentPublicationIds)
          ? extra.matchAlertSentPublicationIds.map((entry: any) => String(entry ?? "").trim()).filter(Boolean)
          : []
      );
      const baselineRaw = String(extra.matchAlertCreatedAt ?? service.createdAt?.toISOString?.() ?? "").trim();
      const baselineAt = baselineRaw ? new Date(baselineRaw) : service.createdAt;
      const baselineTime = !Number.isNaN(baselineAt?.getTime?.() ?? NaN)
        ? baselineAt.getTime()
        : new Date(service.createdAt).getTime();

      const matches = activePublications.filter((publication: any) => {
        const publicationCreatedTime = new Date(publication.createdAt).getTime();
        if (publicationCreatedTime < baselineTime) return false;
        if (sentPublicationIds.has(String(publication.id))) return false;
        if (!publicationAllowsPassport(publication, passportCountry)) return false;
        if (!publicationMatchesDestination(publication, destinationCountry)) return false;
        if (!publicationMatchesCategories(publication, selectedCategories)) return false;
        if (queryText) {
          const haystack = [
            publication.title,
            publication.description,
            publication.category,
            publication.subcategory,
            publication.country,
            publication.city,
          ].filter(Boolean).join(" ");
          if (!fuzzyIncludes(haystack, queryText)) return false;
        }
        return true;
      });

      if (!matches.length) continue;

      const moreUrl = buildMoreUrl({
        baseUrl,
        searchUrl,
        category: selectedCategories[0] ?? "",
        destinationCountry,
        passportCountry,
      });

      const batchKey = createHash("sha256").update(JSON.stringify(matches.map((p: any)=>String(p.id)).sort())).digest("hex");
      const delivery = await deliverMailEvent(`matches:${service.id}:${batchKey}`, "matches", () => sendTravelInterestMatchesEmail({
        email,
        locale,
        recipientName: String(extra.name ?? "").trim(),
        totalMatches: matches.length,
        moreUrl,
        matches: matches.slice(0, 6).map((publication: any) => ({
          title: String(publication.title ?? "").trim(),
          description: String(publication.description ?? "").trim(),
          priceLabel: publication.price
            ? `${String(publication.currency ?? "").trim() || ""} ${String(publication.price ?? "").trim()}`.trim()
            : "",
          detailUrl: `${baseUrl}/${publication.primaryGroupKey === "prestacion" ? "prestaciones" : "publicacion"}/${encodeURIComponent(String(publication.id))}`,
          imageUrl: Array.isArray(publication.images) ? String(publication.images[0] ?? "").trim() : "",
          country: String(publication.country ?? "").trim(),
        })),
      }));
      if (delivery !== "sent") continue;

      extra.matchAlertSentPublicationIds = Array.from(
        new Set([
          ...sentPublicationIds,
          ...matches.map((publication: any) => String(publication.id)),
        ])
      );
      extra.lastMatchAlertAt = new Date().toISOString();

      await prisma.$executeRawUnsafe(
        `
          UPDATE travel_services
          SET "whatSearching" = (COALESCE(NULLIF("whatSearching", ''), '{}')::jsonb || $2::jsonb)::text,
              "updatedAt" = NOW()
          WHERE id = $1 AND "whatSearching" IS NOT DISTINCT FROM $3
        `,
        String(service.id),
        JSON.stringify({ matchAlertSentPublicationIds: extra.matchAlertSentPublicationIds, lastMatchAlertAt: extra.lastMatchAlertAt }), service.whatSearching,
      );

      sent += 1;
    }

    return NextResponse.json({ ok: true, scanned, sent });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  }
}
