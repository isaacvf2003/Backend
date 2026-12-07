import { categoryUsage } from "@/app/api/_lib/taxonomyIntegrity";
import { NextResponse } from "next/server";
import prisma from "@/app/lib/prisma";
import type { Prisma } from "@prisma/client";
import { syncTaxonomyReferences } from "@/app/lib/syncTaxonomyReferences";
import { isPriceGroupId } from "@/app/lib/ensurePriceBlock";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";
const CATEGORY_ICON_META_KEY = "__iconImageUrl";
const CATEGORY_CARD_IMAGE_META_KEY = "__cardImageUrl";
const CATEGORY_ORDER_META_KEY = "__order";
const CATEGORY_VISIBLE_IN_CARD_META_KEY = "__visibleInCard";

async function categoryOrderColumnExists() {
  try {
    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'categories'
        AND column_name = 'order'
    `;
    return columns.length > 0;
  } catch {
    try {
      const tableInfo = await prisma.$queryRaw<Array<{ name: string }>>`PRAGMA table_info("categories")`;
      return tableInfo.some((column) => column.name === "order");
    } catch {
      return false;
    }
  }
}

function normalizeTaxonomyType(input: unknown) {
  const raw = String(input ?? "").trim().toLowerCase();
  if (["", "default", "inherit", "predeterminado"].includes(raw)) return "";
  if (["voluntariado", "voluntario", "voluntariados", "destino", "destinos"].includes(raw)) return "categoria";
  return raw;
}

function withCategoryIconInI18n(
  i18n: Record<string, string> | null | undefined,
  iconImageUrl: string | null,
  cardImageUrl: string | null,
  order?: number | null,
  visibleInCard?: boolean | null
) {
  const next = { ...(i18n ?? {}) } as Record<string, string>;
  if (iconImageUrl) next[CATEGORY_ICON_META_KEY] = iconImageUrl;
  else delete next[CATEGORY_ICON_META_KEY];
  if (cardImageUrl) next[CATEGORY_CARD_IMAGE_META_KEY] = cardImageUrl;
  else delete next[CATEGORY_CARD_IMAGE_META_KEY];
  if (order != null && Number.isFinite(Number(order))) next[CATEGORY_ORDER_META_KEY] = String(Number(order));
  if (visibleInCard !== undefined && visibleInCard !== null) next[CATEGORY_VISIBLE_IN_CARD_META_KEY] = visibleInCard ? "true" : "false";
  return next;
}

function readCategoryIconFromI18n(i18n: unknown) {
  if (!i18n || typeof i18n !== "object") return null;
  const iconValue = (i18n as Record<string, unknown>)[CATEGORY_ICON_META_KEY];
  const icon = String(iconValue ?? "").trim();
  return icon || null;
}

function readCategoryCardImageFromI18n(i18n: unknown) {
  if (!i18n || typeof i18n !== "object") return null;
  const imageValue = (i18n as Record<string, unknown>)[CATEGORY_CARD_IMAGE_META_KEY];
  const image = String(imageValue ?? "").trim();
  return image || null;
}

function readCategoryVisibleInCardFromI18n(i18n: unknown, fallback = false) {
  if (!i18n || typeof i18n !== "object") return fallback;
  const raw = (i18n as Record<string, unknown>)[CATEGORY_VISIBLE_IN_CARD_META_KEY];
  if (raw === undefined || raw === null || raw === "") return fallback;
  return raw === true || String(raw).trim().toLowerCase() === "true";
}

async function resolveInheritedTaxonomyType(parentId: string | null, blockId: string | null, db: Prisma.TransactionClient, seen = new Set<string>()): Promise<string | null> {
  if (parentId) {
    if (seen.has(parentId)) return null;
    seen.add(parentId);
    const parent = await db.category.findUnique({
      where: { id: parentId },
      select: { id: true, taxonomyType: true, parentId: true, blockId: true },
    });
    if (!parent) return null;
    const parentType = normalizeTaxonomyType(parent.taxonomyType);
    if (parentType) return parentType;
    return resolveInheritedTaxonomyType(parent.parentId ?? null, parent.blockId ?? blockId, db, seen);
  }

  if (!blockId) return null;
  const block = await db.filterGroup.findUnique({ where: { id: blockId }, select: { taxonomyType: true } });
  const blockType = normalizeTaxonomyType(block?.taxonomyType ?? "");
  return blockType || "categoria";
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const params = await ctx.params;
  await ensureSameOriginRequest();
  const { error } = await requireAdmin();
  if (error) return error;

  const body = (await req.json().catch(() => ({}))) as Partial<{
    description: string;
    expectedUpdatedAt: string;
    descriptionI18n: Record<string, string> | null;
    taxonomyType: string;
    parentId: string | null;
    blockId: string | null;
    isPublicVisible: boolean;
    isPrimaryCategory: boolean;
    visibleInCard: boolean;
    iconImageUrl: string | null;
    cardImageUrl: string | null;
    order: number;
  }>;

  const hasOrderColumn = body.order !== undefined && await categoryOrderColumnExists();
  try {
    const result = await prisma.$transaction(async (tx) => {
  const existingCategory = await tx.category.findUnique({ where: { id: params.id } });
  if (!existingCategory) return { status: 404, body: { ok: false, error: "Categoría no encontrada" } };
  if (body.expectedUpdatedAt !== undefined && (typeof body.expectedUpdatedAt !== "string" || new Date(body.expectedUpdatedAt).getTime() !== existingCategory.updatedAt.getTime())) {
    return { status: 409, body: { ok: false, error: "La categoría fue modificada desde que la abriste. Recarga antes de guardar." } };
  }
  const parentId = body.parentId === undefined ? existingCategory.parentId : body.parentId;
  const blockId = body.blockId === undefined ? existingCategory.blockId : body.blockId;
  const nextLabel = String(body.description ?? existingCategory.description).trim();
  if (!nextLabel) return { status: 400, body: { ok: false, error: "El nombre de la categoría es obligatorio." } };
  const rawTaxonomyType = normalizeTaxonomyType(body.taxonomyType ?? existingCategory.taxonomyType);
  const categories = await tx.category.findMany({ select: { id: true, description: true, parentId: true, blockId: true } });
  const byId = new Map(categories.map(category => [category.id, category]));
  const seenParents = new Set([params.id]);
  for (let cursor = parentId; cursor;) {
    if (seenParents.has(cursor)) return { status: 409, body: { ok: false, error: "La categoría no puede ser su propio ancestro." } };
    seenParents.add(cursor);
    const parent = byId.get(cursor);
    if (!parent) return { status: 400, body: { ok: false, error: "Categoría padre no encontrada." } };
    cursor = parent.parentId;
  }
  const parentCategory = parentId ? byId.get(parentId) : null;
  const resolvedBlockId = parentCategory?.blockId ?? blockId;
  const inheritedTaxonomyType = await resolveInheritedTaxonomyType(parentId, resolvedBlockId, tx);
  const resolvedTaxonomyType = rawTaxonomyType || String(inheritedTaxonomyType || "categoria").trim();
  if (parentId !== existingCategory.parentId || resolvedBlockId !== existingCategory.blockId || resolvedTaxonomyType !== existingCategory.taxonomyType) {
    const usage = await categoryUsage(tx,[params.id]);
    const hasChildren = categories.some(category=>category.parentId===params.id);
    const linked = existingCategory.blockId ? await tx.filterOption.count({where:{groupId:existingCategory.blockId,label:{equals:existingCategory.description,mode:"insensitive"}}}) : 0;
    if (usage.publications || usage.applications || hasChildren || linked) return {status:409,body:{ok:false,error:"La categoría tiene asociaciones. Reasigna sus referencias antes de moverla.",usage}};
  }
  const normalizeLabel = (value: string) => value.trim().normalize("NFC").toLocaleLowerCase("es");
  const nameChanged = nextLabel !== existingCategory.description;
  const translationsChanged = body.descriptionI18n != null && Object.entries(body.descriptionI18n).some(([key, value]) => !key.startsWith("__") && (existingCategory.descriptionI18n as Record<string, unknown> | null)?.[key] !== value);
  const syncNames = nameChanged || translationsChanged;
  if (syncNames && categories.some(category => category.id !== params.id && [normalizeLabel(existingCategory.description), normalizeLabel(nextLabel)].includes(normalizeLabel(category.description)))) {
    return { status: 409, body: { ok: false, error: "Hay otra categoría con el nombre anterior o el nuevo. Resuelve la duplicidad antes de cambiar las referencias de publicaciones." } };
  }
  const iconImageUrlInput = String(body.iconImageUrl ?? "").trim() || null;
  const cardImageUrlInput = String(body.cardImageUrl ?? "").trim() || null;
  const iconImageUrl =
    body.iconImageUrl === undefined
      ? readCategoryIconFromI18n(existingCategory.descriptionI18n)
      : iconImageUrlInput;
  const cardImageUrl =
    body.cardImageUrl === undefined
      ? readCategoryCardImageFromI18n(existingCategory.descriptionI18n)
      : cardImageUrlInput;
  const isPrimaryCategory =
    body.isPrimaryCategory === undefined ? existingCategory.isPrimaryCategory === true : body.isPrimaryCategory === true;
  const visibleInCard = isPrimaryCategory;
  const orderValue = body.order != null && Number.isFinite(Number(body.order)) ? Number(body.order) : null;

  const nextI18n = { ...((existingCategory.descriptionI18n as Record<string, string> | null) ?? {}), ...(body.descriptionI18n ?? {}), es: nextLabel };
  const updated = await tx.category.update({
    where: { id: params.id },
    data: {
      description: nextLabel,
      descriptionI18n: withCategoryIconInI18n(nextI18n, visibleInCard ? iconImageUrl : null, visibleInCard ? cardImageUrl : null, orderValue, visibleInCard),
      taxonomyType: resolvedTaxonomyType,
      parentId,
      blockId: resolvedBlockId,
      isPublicVisible: body.isPublicVisible,
      isPrimaryCategory,
    },
  });

  // Keep the linked FilterOption in sync so editing a category/subcategory updates it in place
  // instead of leaving an orphaned option with the old label.
  const targetBlockId = existingCategory.blockId ?? resolvedBlockId;
  let matchingOptionId: string | null = null;
  if (targetBlockId && syncNames) {
    const normLabel = (value: unknown) =>
      String(value ?? "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .trim();

    const oldParentCategory = existingCategory.parentId
      ? await tx.category.findUnique({
          where: { id: existingCategory.parentId },
          select: { description: true },
        })
      : null;

    const groupOptions = await tx.filterOption.findMany({
      where: { groupId: targetBlockId },
      select: { id: true, label: true, parentId: true },
    });

    const expectedParentOptionId = oldParentCategory
      ? groupOptions.find(
          (opt) => normLabel(opt.label) === normLabel(oldParentCategory.description) && !opt.parentId
        )?.id ?? null
      : null;

    const oldNorm = normLabel(existingCategory.description);
    const exactOptions = groupOptions.filter(opt => normLabel(opt.label) === oldNorm && (opt.parentId ?? null) === expectedParentOptionId);
    const allMatches = groupOptions.filter(opt => normLabel(opt.label) === oldNorm);
    if (exactOptions.length > 1 || (!exactOptions.length && allMatches.length > 1)) throw new Error("TAXONOMY_AMBIGUOUS");
    const matchingOption = exactOptions[0] ?? allMatches[0];
    if (matchingOption) {
      matchingOptionId = matchingOption.id;
      const rawI18n = nextI18n;
      const cleanLabelI18n: Record<string, string> = {};
      if (rawI18n && typeof rawI18n === "object") {
        for (const [k, v] of Object.entries(rawI18n)) {
          if (!k.startsWith("__") && typeof v === "string") {
            cleanLabelI18n[k] = v;
          }
        }
      }
      cleanLabelI18n.es = nextLabel;

      await tx.filterOption.update({
        where: { id: matchingOption.id },
        data: {
          label: nextLabel,
          labelI18n: cleanLabelI18n,
        },
      });
    }
  }
  if (orderValue !== null && hasOrderColumn) {
    await tx.$executeRaw`UPDATE "categories" SET "order" = ${orderValue} WHERE "id" = ${params.id}`;
    (updated as any).order = orderValue;
  }

  let synchronized = { publications: 0, travelServices: 0 };
  if (syncNames) {
    // A legacy text reference cannot distinguish equal labels in different blocks.
    // Refuse ambiguous updates rather than silently reclassifying unrelated records.
    const allOptions = await tx.filterOption.findMany({ select: { id: true, label: true } });
    if (allOptions.some(option => option.id !== matchingOptionId && [normalizeLabel(existingCategory.description), normalizeLabel(nextLabel)].includes(normalizeLabel(option.label)))) throw new Error("TAXONOMY_AMBIGUOUS");
    const translations: Record<string, string> = { es: nextLabel };
    const rawTranslations = updated.descriptionI18n;
    if (rawTranslations && typeof rawTranslations === "object" && !Array.isArray(rawTranslations)) {
      for (const locale of ["en", "pt", "it"]) {
        const value = rawTranslations[locale];
        if (typeof value === "string" && value.trim()) translations[locale] = value;
      }
    }
    synchronized = await syncTaxonomyReferences(tx, existingCategory.description, nextLabel, translations, [...categories.map(category => category.description), ...allOptions.map(option => option.label)], existingCategory.taxonomyType);
  }
  return { status: 200, body: { ok: true, item: updated, synchronized } };
    }, { isolationLevel: "Serializable", timeout: 30000 });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "";
    const code = (error as { code?: string } | null)?.code;
    if (message === "TAXONOMY_AMBIGUOUS") return NextResponse.json({ ok: false, error: "Existen opciones con nombres ambiguos. No se modificó ninguna referencia." }, { status: 409 });
    if (message === "TAXONOMY_CONFLICT" || code === "P2034") return NextResponse.json({ ok: false, error: "Otro usuario modificó los datos. Recarga la clasificación e inténtalo de nuevo." }, { status: 409 });
    console.error("Taxonomy update failed", error);
    return NextResponse.json({ ok: false, error: "No se pudo actualizar la categoría. No se guardaron cambios parciales." }, { status: 500 });
  }
}

export async function DELETE(_: Request, ctx: { params: Promise<{ id: string }> }) {
  const params = await ctx.params;
  await ensureSameOriginRequest();
  const { error } = await requireAdmin();
  if (error) return error;

  const target = await prisma.category.findUnique({
    where: { id: params.id },
    select: { id: true, blockId: true, description: true, taxonomyType: true },
  });
  if (!target) return NextResponse.json({ ok: false, error: "Categoría no encontrada" }, { status: 404 });
  if (await isPriceGroupId(target.blockId)) {
    return NextResponse.json({ ok: false, error: "Las categorías del bloque Precio son obligatorias y no se pueden eliminar." }, { status: 400 });
  }

  const categories = await prisma.category.findMany({
    select: { id: true, parentId: true, blockId: true, description: true, taxonomyType: true },
  });
  const childrenByParent = new Map<string, Array<{ id: string; blockId: string | null; description: string; taxonomyType: string }>>();
  categories.forEach((category) => {
    if (!category.parentId) return;
    childrenByParent.set(category.parentId, [
      ...(childrenByParent.get(category.parentId) ?? []),
      { id: category.id, blockId: category.blockId, description: category.description, taxonomyType: category.taxonomyType },
    ]);
  });

  const toDeleteIds = new Set<string>();
  const categoryIdsByBlock = new Map<string, Set<string>>();
  const queue = [{ id: target.id, blockId: target.blockId, description: target.description, taxonomyType: target.taxonomyType }];
  while (queue.length) {
    const current = queue.shift()!;
    if (toDeleteIds.has(current.id)) continue;
    toDeleteIds.add(current.id);
    if (current.blockId) {
      const bucket = categoryIdsByBlock.get(current.blockId) ?? new Set<string>();
      bucket.add(current.id);
      categoryIdsByBlock.set(current.blockId, bucket);
    }
    (childrenByParent.get(current.id) ?? []).forEach((child) => queue.push(child));
  }

  const normLabel = (value: unknown) =>
    String(value ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .trim();

  try {
  await prisma.$transaction(async (tx) => {
    const usage = await categoryUsage(tx,Array.from(toDeleteIds));
    if (usage.publications || usage.applications) throw new Error("TAXONOMY_IN_USE");
    // Do not cascade through children or homonymous filter options implicitly.
    if(toDeleteIds.size > 1) throw new Error("TAXONOMY_HAS_CHILDREN");
    for (const [blockId, categoryIds] of categoryIdsByBlock.entries()) {
      const options = await tx.filterOption.findMany({
        where: { groupId: blockId },
        select: { id: true, label: true, parentId: true },
      });
      const byLabel = new Map<string, string[]>();
      options.forEach((option) => {
        const key = normLabel(option.label);
        byLabel.set(key, [...(byLabel.get(key) ?? []), option.id]);
      });
      const categoryDescriptions = categories
        .filter((category) => categoryIds.has(category.id))
        .map((category) => normLabel(category.description));
      const seedIds = categoryDescriptions.flatMap((description) => byLabel.get(description) ?? []);
      const toDeleteOptionIds = new Set(seedIds);
      let changed = true;
      while (changed) {
        changed = false;
        options.forEach((option) => {
          if (option.parentId && toDeleteOptionIds.has(option.parentId) && !toDeleteOptionIds.has(option.id)) {
            toDeleteOptionIds.add(option.id);
            changed = true;
          }
        });
      }
      if (toDeleteOptionIds.size) {
        if(toDeleteOptionIds.size > 1 || await tx.publicationFilterOption.count({where:{filterOptionId:{in:Array.from(toDeleteOptionIds)}}})) throw new Error("TAXONOMY_IN_USE");
        await tx.filterOption.deleteMany({ where: { id: { in: Array.from(toDeleteOptionIds) } } });
      }
    }
    await tx.category.deleteMany({ where: { id: { in: Array.from(toDeleteIds) } } });
  }, {isolationLevel:"Serializable",timeout:30000});
  } catch(error) {
    if(error instanceof Error && ["TAXONOMY_IN_USE","TAXONOMY_HAS_CHILDREN"].includes(error.message)) return NextResponse.json({ok:false,error:"La categoría tiene publicaciones, solicitudes, filtros o subcategorías asociados. Ocúltala o reasigna las referencias antes de eliminarla."},{status:409});
    return NextResponse.json({ok:false,error:"No se pudo eliminar la categoría. Recarga e intenta nuevamente."},{status:409});
  }

  return NextResponse.json({ ok: true });
}
