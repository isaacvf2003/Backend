import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { upsertDashboardPublicationHistory } from "@/app/api/_lib/dashboardHistory";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function syncPublicationHistorySafely(input: Parameters<typeof upsertDashboardPublicationHistory>[0]) {
  try {
    await upsertDashboardPublicationHistory(input);
  } catch (error) {
    console.error("[publications] No se pudo sincronizar el historial del dashboard", input.sourceId, error);
  }
}

export async function GET() {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  const items = await prisma.publication.findMany({
    orderBy: [{ createdAt: "desc" }],
    include: {
      filterOptions: {
        include: { filterOption: true },
      },
    },
  });
  return NextResponse.json({ ok: true, items });
}

function parseExpirationDate(val: unknown): Date | null {
  if (!val) return null;
  const str = String(val).trim();
  if (!str) return null;
  const date = new Date(str);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export async function POST(req: Request) {
  try {
    await ensureSameOriginRequest();
    const guard = await requireAdmin();
    if (guard.error) return guard.error;

    const body = await req.json();

    const created = await prisma.publication.create({
      data: {
        title: String(body.title ?? "").trim(),
        titleI18n: body.titleI18n ?? null,
        description: String(body.description ?? "").trim(),
        descriptionI18n: body.descriptionI18n ?? null,
        status: String(body.status ?? "active"),
        featured: Boolean(body.featured),

        category: body.category ?? null,
        categoryI18n: body.categoryI18n ?? null,
        subcategory: body.subcategory ?? null,
        subcategoryI18n: body.subcategoryI18n ?? null,
        primaryGroupKey: body.primaryGroupKey ?? null,
        contentLanguage: body.contentLanguage ?? null,
        publisherName: body.publisherName ?? null,

        country: body.country ?? null,
        headquarterCountry: body.headquarterCountry ?? null,
        city: body.city ?? null,

        currency: body.currency ?? null,
        price: body.price ?? null,

        languages: body.languages ?? null,
        images: body.images ?? null,
        website: body.website ?? null,
        socialLinks: body.socialLinks ?? null,
        expiration: parseExpirationDate(body.expiration),

        fields: body.fields ?? {},
        filterOptions: {
          create: Array.isArray(body.filterOptionIds)
            ? body.filterOptionIds.map((id: string) => ({ filterOptionId: id }))
            : [],
        },
      },
      include: {
        filterOptions: {
          include: { filterOption: true },
        },
      },
    });

    await syncPublicationHistorySafely({
      sourceId: created.id,
      status: created.status,
      isDeleted: false,
      featured: created.featured,
      price: created.price,
      country: created.country,
      headquarterCountry: created.headquarterCountry,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    });

    return NextResponse.json({ ok: true, item: created });
  } catch (e: unknown) {
    const err = e as { message?: string; code?: string; meta?: unknown };
    const details = typeof err?.meta === "object" && err.meta
      ? JSON.stringify(err.meta)
      : "";
    const message = String(err?.message ?? "Error al crear la publicación");
    return NextResponse.json({ ok: false, error: `${message}${details ? ` · ${details}` : ""}` }, { status: 400 });
  }
}

export async function PUT(req: Request) {
  try {
    await ensureSameOriginRequest();
    const guard = await requireAdmin();
    if (guard.error) return guard.error;

    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ ok: false, error: "Missing id" }, { status: 400 });
    }
    const body = await req.json();
    const filterOptionIds = Array.isArray(body.filterOptionIds) ? body.filterOptionIds : [];

    const updated = await prisma.publication.update({
      where: { id },
      data: {
        title: String(body.title ?? "").trim(),
        titleI18n: body.titleI18n ?? null,
        description: String(body.description ?? "").trim(),
        descriptionI18n: body.descriptionI18n ?? null,
        status: String(body.status ?? "active"),
        featured: Boolean(body.featured),

        category: body.category ?? null,
        categoryI18n: body.categoryI18n ?? null,
        subcategory: body.subcategory ?? null,
        subcategoryI18n: body.subcategoryI18n ?? null,
        primaryGroupKey: body.primaryGroupKey ?? null,
        contentLanguage: body.contentLanguage ?? null,
        publisherName: body.publisherName ?? null,

        country: body.country ?? null,
        headquarterCountry: body.headquarterCountry ?? null,
        city: body.city ?? null,

        currency: body.currency ?? null,
        price: body.price ?? null,

        languages: body.languages ?? null,
        images: body.images ?? null,
        website: body.website ?? null,
        socialLinks: body.socialLinks ?? null,
        expiration: parseExpirationDate(body.expiration),
        fields: body.fields ?? {},

        filterOptions: {
          deleteMany: {},
          create: filterOptionIds.map((filterOptionId: string) => ({ filterOptionId })),
        },
      },
      include: {
        filterOptions: {
          include: { filterOption: true },
        },
      },
    });

    await syncPublicationHistorySafely({
      sourceId: updated.id,
      status: updated.status,
      isDeleted: false,
      featured: updated.featured,
      price: updated.price,
      country: updated.country,
      headquarterCountry: updated.headquarterCountry,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    });

    return NextResponse.json({ ok: true, item: updated });
  } catch (e: unknown) {
    const err = e as { message?: string; code?: string; meta?: unknown };
    const details = typeof err?.meta === "object" && err.meta
      ? JSON.stringify(err.meta)
      : "";
    const message = String(err?.message ?? "Error al actualizar la publicación");
    return NextResponse.json({ ok: false, error: `${message}${details ? ` · ${details}` : ""}` }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  try {
    await ensureSameOriginRequest();
    const guard = await requireAdmin();
    if (guard.error) return guard.error;

    const body = await req.json();
    const id = String(body.id ?? "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "Missing id" }, { status: 400 });
    }

    const data: Record<string, unknown> = {};
    if (body.status !== undefined) data.status = String(body.status).trim();
    if (body.titleI18n !== undefined) data.titleI18n = body.titleI18n;
    if (body.descriptionI18n !== undefined) data.descriptionI18n = body.descriptionI18n;
    if (body.categoryI18n !== undefined) data.categoryI18n = body.categoryI18n;
    if (body.subcategoryI18n !== undefined) data.subcategoryI18n = body.subcategoryI18n;
    if (body.fields !== undefined) data.fields = body.fields;
    if (body.socialLinks !== undefined) data.socialLinks = body.socialLinks;
    if (body.languages !== undefined) data.languages = body.languages;

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ ok: false, error: "No fields to update" }, { status: 400 });
    }

    const updated = await prisma.publication.update({
      where: { id },
      data,
      include: {
        filterOptions: {
          include: { filterOption: true },
        },
      },
    });

    await syncPublicationHistorySafely({
      sourceId: updated.id,
      status: updated.status,
      isDeleted: false,
      featured: updated.featured,
      price: updated.price,
      country: updated.country,
      headquarterCountry: updated.headquarterCountry,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    });

    return NextResponse.json({ ok: true, item: updated });
  } catch (e: unknown) {
    const err = e as { message?: string };
    return NextResponse.json({ ok: false, error: String(err?.message ?? "Error al actualizar estado") }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  await ensureSameOriginRequest();
  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) return NextResponse.json({ ok: false, error: "Missing id" }, { status: 400 });

  const current = await prisma.publication.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      featured: true,
      price: true,
      country: true,
      headquarterCountry: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (current) {
    await syncPublicationHistorySafely({
      sourceId: current.id,
      status: current.status,
      isDeleted: true,
      featured: current.featured,
      price: current.price,
      country: current.country,
      headquarterCountry: current.headquarterCountry,
      createdAt: current.createdAt,
      updatedAt: new Date(),
      deletedAt: new Date(),
    });
  }

  await prisma.publication.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
