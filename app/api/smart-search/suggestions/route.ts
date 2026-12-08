import { publicationMatchesPassport } from "@/app/lib/passportFilter";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { rateLimitShared, rateLimitSharedGlobal, withConcurrencyLimit } from "@/app/api/_lib/security";
import { catalogSuggestions } from "@/app/lib/catalogSuggestions";
import {
  sanitizeSuggestionText,
} from "@/app/lib/smartSearchScraping";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const SUGGESTION_CACHE_TTL_MS = 180_000;
const globalSuggestionStore = globalThis as typeof globalThis & {
  __travelgrinSuggestionsPubsCache?: { data: any[]; timestamp: number };
};

async function loadActivePublicationsForSuggestions() {
  const now = Date.now();
  const cached = globalSuggestionStore.__travelgrinSuggestionsPubsCache;
  if (cached && now - cached.timestamp < SUGGESTION_CACHE_TTL_MS) {
    return cached.data;
  }

  const rows = await prisma.publication.findMany({
    where: { status: "active" },
    orderBy: [{ featured: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      status: true,
      featured: true,
      title: true,
      titleI18n: true,
      description: true,
      descriptionI18n: true,
      subcategory: true,
      category: true,
      categoryI18n: true,
      primaryGroupKey: true,
      publisherName: true,
      country: true,
      city: true,
      fields: true,
      expiration: true,
    },
  });

  globalSuggestionStore.__travelgrinSuggestionsPubsCache = { data: rows, timestamp: now };
  return rows;
}

export async function GET(req: Request) {
  const limited = await rateLimitShared(req, "smart-search-suggestions", 90, 60_000);
  if (limited) return limited;

  try {
    const url = new URL(req.url);
    const q = sanitizeSuggestionText(url.searchParams.get("q") ?? "", 200);
    const locale = sanitizeSuggestionText(url.searchParams.get("locale") ?? "es", 5).toLowerCase();
    const destinationCountry = sanitizeSuggestionText(url.searchParams.get("destinationCountry") ?? "", 60);
    const passportCountry = sanitizeSuggestionText(url.searchParams.get("passportCountry") ?? "", 60);
    const rotateRaw = Number(url.searchParams.get("rotate") ?? "0");
    const rotateSeed = Number.isFinite(rotateRaw) ? Math.trunc(rotateRaw) : 0;
    const defaultLimit = q ? 8 : 48;
    const limitRaw = Number(url.searchParams.get("limit") ?? String(defaultLimit));
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.trunc(limitRaw), 1), 60)
      : defaultLimit;

    const publications = (await loadActivePublicationsForSuggestions()).filter(pub => !passportCountry || publicationMatchesPassport(pub, passportCountry));
    const globalLimited = await rateLimitSharedGlobal("smart-search-suggestions-global", 240, 60_000);
    if (globalLimited) return globalLimited;
    const locked = await withConcurrencyLimit("smart-search-suggestions-ai", 6, () => catalogSuggestions(publications, {
      locale, query: q, destinationCountry, passportCountry, rotateSeed, limit,
    }));
    if (!locked.acquired) return NextResponse.json({ok:false,items:[]},{status:429,headers:{"Retry-After":"3"}});
    const items = locked.value;

    const cacheHeader = !q && !passportCountry
      ? "public, max-age=180, s-maxage=600, stale-while-revalidate=900"
      : "no-store";

    return NextResponse.json(
      {
        ok: true,
        items,
        rotatedAt: Date.now(),
      },
      {
        headers: {
          "Cache-Control": cacheHeader,
        },
      }
    );
  } catch (error) {
    console.error("[smart-search/suggestions] Error:", error);
    return NextResponse.json(
      { ok: false, items: [], error: "No se pudieron cargar las sugerencias." },
      { status: 500 }
    );
  }
}

