import { publicationListResponse } from "@/app/lib/publicationListMedia";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { upsertDashboardPublicationHistory } from "@/app/api/_lib/dashboardHistory";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { logAutomationAction } from "@/app/api/_lib/automationAuth";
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

export async function GET(request: Request) {
  const guard = await requireAdmin(request);
  if (guard.error) return guard.error;

  const items = await prisma.publication.findMany({
    orderBy: [{ createdAt: "desc" }],
    include: {
      filterOptions: {
        include: { filterOption: true },
      },
    },
  });
  if (new URL(request.url).searchParams.get("media") === "compact") return publicationListResponse({ ok: true, items });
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
    const guard = await requireAdmin(req);
    if (guard.error) return guard.error;
    if (!guard.isAutomation) {
      await ensureSameOriginRequest();
    }

    const body = await req.json();

    const descriptionText = String(body.description ?? "").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
    if (!descriptionText || /^sin[\s_-]*datos$/i.test(descriptionText)) {
      return NextResponse.json({ ok: false, error: "Completá la descripción antes de guardar." }, { status: 422 });
    }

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

    if (guard.isAutomation) {
      void logAutomationAction({
        method: "POST",
        endpoint: "/api/admin/publications",
        publicationId: created.id,
        statusCode: 200,
        details: { status: created.status, title: created.title },
      });
    }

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
    const guard = await requireAdmin(req);
    if (guard.error) return guard.error;
    if (!guard.isAutomation) {
      await ensureSameOriginRequest();
    }

    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ ok: false, error: "Missing id" }, { status: 400 });
    }
    const body = await req.json();
    const filterOptionIds = Array.isArray(body.filterOptionIds) ? body.filterOptionIds : [];

    // Optimistic concurrency check: warn if the publication was updated elsewhere since opened
    const expectedUpdatedAtRaw = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
    const forceOverwrite = Boolean(body.forceOverwrite);
    if (expectedUpdatedAtRaw && !forceOverwrite) {
      const expectedMs = new Date(expectedUpdatedAtRaw).getTime();
      if (Number.isFinite(expectedMs)) {
        const currentRow = await prisma.publication.findUnique({
          where: { id },
          select: { id: true, updatedAt: true, title: true, status: true },
        });
        if (!currentRow) {
          return NextResponse.json({ ok: false, error: "La publicación ya no existe." }, { status: 404 });
        }
        const currentMs = currentRow.updatedAt.getTime();
        if (Math.abs(currentMs - expectedMs) > 1000) {
          return NextResponse.json(
            {
              ok: false,
              code: "CONFLICT_MODIFIED",
              error:
                "Esta publicación cambió desde que la abriste (por API o en otra pestaña). Recargá la versión actual para no pisar cambios.",
              serverUpdatedAt: currentRow.updatedAt.toISOString(),
            },
            { status: 409 },
          );
        }
      }
    }

    const nextStatus = String(body.status ?? "active");
    const rawPutFields: Record<string, Prisma.InputJsonValue | null> =
      body.fields && typeof body.fields === "object" && !Array.isArray(body.fields)
        ? { ...(body.fields as Record<string, Prisma.InputJsonValue | null>) }
        : {};
    if (nextStatus.toLowerCase().trim() === "active") {
      rawPutFields.needsAdminReview = false;
      delete rawPutFields.adminReviewReason;
      if (!rawPutFields.adminReviewResolvedAt) {
        rawPutFields.adminReviewResolvedAt = new Date().toISOString();
      }
    }

    const updated = await prisma.publication.update({
      where: { id },
      data: {
        title: String(body.title ?? "").trim(),
        titleI18n: body.titleI18n ?? null,
        description: String(body.description ?? "").trim(),
        descriptionI18n: body.descriptionI18n ?? null,
        status: nextStatus,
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
        fields: rawPutFields as Prisma.InputJsonObject,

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

    if (guard.isAutomation) {
      void logAutomationAction({
        method: "PUT",
        endpoint: "/api/admin/publications",
        publicationId: updated.id,
        statusCode: 200,
        details: { status: updated.status, title: updated.title },
      });
    }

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
    const guard = await requireAdmin(req);
    if (guard.error) return guard.error;
    if (!guard.isAutomation) {
      await ensureSameOriginRequest();
    }

    const body = await req.json();
    const id = String(body.id ?? "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "Missing id" }, { status: 400 });
    }

    const data: Prisma.PublicationUpdateInput = {};
    if (body.status !== undefined) data.status = String(body.status).trim();
    if (body.titleI18n !== undefined) data.titleI18n = body.titleI18n ?? Prisma.JsonNull;
    if (body.descriptionI18n !== undefined) data.descriptionI18n = body.descriptionI18n ?? Prisma.JsonNull;
    if (body.categoryI18n !== undefined) data.categoryI18n = body.categoryI18n ?? Prisma.JsonNull;
    if (body.subcategoryI18n !== undefined) data.subcategoryI18n = body.subcategoryI18n ?? Prisma.JsonNull;
    if (body.fields !== undefined) data.fields = body.fields ?? Prisma.JsonNull;
    if (body.socialLinks !== undefined) data.socialLinks = body.socialLinks ?? Prisma.JsonNull;
    if (body.languages !== undefined) data.languages = body.languages ?? Prisma.JsonNull;

    if (typeof data.status === "string" && data.status.toLowerCase() === "active") {
      let mergedFields: Record<string, Prisma.InputJsonValue | null> | null =
        body.fields && typeof body.fields === "object" && !Array.isArray(body.fields)
          ? { ...(body.fields as Record<string, Prisma.InputJsonValue | null>) }
          : null;
      if (!mergedFields) {
        const existing = await prisma.publication.findUnique({ where: { id }, select: { fields: true } });
        if (existing?.fields && typeof existing.fields === "object" && !Array.isArray(existing.fields)) {
          mergedFields = { ...(existing.fields as Record<string, Prisma.InputJsonValue | null>) };
        }
      }
      if (mergedFields && (mergedFields.needsAdminReview || mergedFields.adminReviewReason)) {
        mergedFields.needsAdminReview = false;
        delete mergedFields.adminReviewReason;
        mergedFields.adminReviewResolvedAt = new Date().toISOString();
        data.fields = mergedFields as Prisma.InputJsonObject;
      }
    }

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

    if (guard.isAutomation) {
      void logAutomationAction({
        method: "PUT",
        endpoint: "/api/admin/publications",
        publicationId: updated.id,
        statusCode: 200,
        details: { status: updated.status, title: updated.title },
      });
    }

    return NextResponse.json({ ok: true, item: updated });
  } catch (e: unknown) {
    const err = e as { message?: string };
    return NextResponse.json({ ok: false, error: String(err?.message ?? "Error al actualizar estado") }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const guard = await requireAdmin(req);
  if (guard.error) return guard.error;
  await ensureSameOriginRequest();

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
