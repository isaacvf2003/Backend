import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { rateLimitShared, rateLimitSharedGlobal, withConcurrencyLimit } from "@/app/api/_lib/security";
import { runLiveSmartSearchPreview } from "@/app/lib/aiSmartSearch";
import { publicationMatchesPassport } from "@/app/lib/passportFilter";
import { sanitizeSuggestionText } from "@/app/lib/smartSearchScraping";

export const dynamic = "force-dynamic";

const PREVIEW_CACHE_TTL_MS = 45_000;
const globalPreviewStore = globalThis as typeof globalThis & {
  __travelgrinPreviewPubsCache?: { data: any[]; timestamp: number };
};

async function loadActivePublicationsForPreview() {
  const now = Date.now();
  const cached = globalPreviewStore.__travelgrinPreviewPubsCache;
  if (cached && now - cached.timestamp < PREVIEW_CACHE_TTL_MS) {
    return cached.data;
  }

  const rows = await prisma.publication.findMany({
    where: { status: "active" },
    orderBy: [{ featured: "desc" }, { createdAt: "desc" }],
    include: {
      filterOptions: {
        include: {
          filterOption: {
            include: {
              group: {
                select: { key: true, label: true, taxonomyType: true },
              },
            },
          },
        },
      },
    },
  });

  globalPreviewStore.__travelgrinPreviewPubsCache = { data: rows, timestamp: now };
  return rows;
}

export async function POST(req: Request) {
  const limited = await rateLimitShared(req, "smart-search-preview", 25, 60_000);
  if (limited) return limited;
  const globalLimited = await rateLimitSharedGlobal("smart-search-preview-global", 180, 60_000);
  if (globalLimited) return globalLimited;

  try {
    const body = await req.json().catch(() => ({}));
    const q = sanitizeSuggestionText(body?.q ?? body?.query ?? "", 450);
    const locale = sanitizeSuggestionText(body?.locale ?? "es", 5).toLowerCase();
    const destinationCountry = sanitizeSuggestionText(body?.destinationCountry ?? "", 60);
    const passportCountry = sanitizeSuggestionText(body?.passportCountry ?? body?.country ?? "", 60);
    const limitRaw = Number(body?.limit ?? 5);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 8) : 5;

    if (!q || q.length < 2) {
      return NextResponse.json({ ok: true, wantsAddressOrHq: false, userGoalSummary: "", items: [] });
    }

    const allPublications = await loadActivePublicationsForPreview();
    const publications = allPublications.filter((pub) => publicationMatchesPassport(pub, passportCountry));
    const locked = await withConcurrencyLimit("smart-search-preview-ai", 6, () =>
      runLiveSmartSearchPreview(publications, q, {
        locale,
        destinationCountry,
        passportCountry,
        limit,
      }),
    );
    if (!locked.acquired) {
      return NextResponse.json(
        { ok: false, wantsAddressOrHq: false, items: [], error: "Buscador ocupado, probá nuevamente en unos segundos." },
        { status: 429, headers: { "Retry-After": "3" } },
      );
    }
    const result = locked.value;

    return NextResponse.json(
      {
        ok: true,
        wantsAddressOrHq: result.wantsAddressOrHq,
        userGoalSummary: result.userGoalSummary,
        items: result.items,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("[smart-search/preview] Error:", error);
    return NextResponse.json(
      { ok: false, wantsAddressOrHq: false, items: [], error: "Error en vista previa inteligente." },
      { status: 500 }
    );
  }
}

