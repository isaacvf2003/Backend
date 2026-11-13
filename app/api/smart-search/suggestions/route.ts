import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { rateLimit } from "@/app/api/_lib/security";
import {
  buildRotatingTitleSuggestions,
  sanitizeSuggestionText,
} from "@/app/lib/smartSearchScraping";

export const dynamic = "force-dynamic";

const SUGGESTION_CACHE_TTL_MS = 45_000;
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
  const limited = rateLimit(req, "smart-search-suggestions", 90, 60_000);
  if (limited) return limited;

  try {
    const url = new URL(req.url);
    const q = sanitizeSuggestionText(url.searchParams.get("q") ?? "", 100);
    const locale = sanitizeSuggestionText(url.searchParams.get("locale") ?? "es", 5).toLowerCase();
    const destinationCountry = sanitizeSuggestionText(url.searchParams.get("destinationCountry") ?? "", 60);
    const rotateRaw = Number(url.searchParams.get("rotate") ?? "0");
    const rotateSeed = Number.isFinite(rotateRaw) ? Math.trunc(rotateRaw) : 0;
    const limitRaw = Number(url.searchParams.get("limit") ?? "8");
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 12) : 8;

    const publications = await loadActivePublicationsForSuggestions();
    const items = buildRotatingTitleSuggestions(publications, {
      locale,
      query: q,
      destinationCountry,
      rotateSeed,
      limit,
    });

    return NextResponse.json(
      {
        ok: true,
        items,
        rotatedAt: Date.now(),
      },
      {
        headers: {
          "Cache-Control": "no-store",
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

