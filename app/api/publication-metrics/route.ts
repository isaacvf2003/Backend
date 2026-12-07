import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { requireAdmin } from "@/app/api/_lib/guard";
import { attachPublicationMetrics } from "@/app/api/_lib/publicationMetrics";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;
  try {
    const url = new URL(req.url);
    const page = Math.max(1, Math.min(100000, Math.trunc(Number(url.searchParams.get("page")) || 1)));
    const perPage = Math.max(1, Math.min(1000, Math.trunc(Number(url.searchParams.get("perPage")) || 500)));
    const rows = await prisma.publication.findMany({
      select: { id: true, title: true, fields: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (page-1)*perPage, take: perPage+1,
    });
    const result = await attachPublicationMetrics(rows.slice(0,perPage));
    const items = result.map(pub => ({ publicationId: pub.id, title: pub.title, analytics: (pub.fields as Record<string, unknown>)?.analytics, updatedAt: pub.updatedAt }));
    return NextResponse.json({ ok: true, items, page, perPage, hasMore: rows.length > perPage }, { headers: {"Cache-Control":"private, no-store"} });
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudieron cargar las métricas." }, { status: 503 });
  }
}
