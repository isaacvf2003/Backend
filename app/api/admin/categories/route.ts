import { categoryUsage } from "@/app/api/_lib/taxonomyIntegrity";
import { NextResponse } from "next/server";
import prisma from "@/app/lib/prisma";
import { isPriceGroupId } from "@/app/lib/ensurePriceBlock";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";
export const dynamic = "force-dynamic";
const CATEGORY_ICON_META_KEY = "__iconImageUrl";
const CATEGORY_CARD_IMAGE_META_KEY = "__cardImageUrl";
const CATEGORY_ORDER_META_KEY = "__order";
const CATEGORY_VISIBLE_IN_CARD_META_KEY = "__visibleInCard";

function badRequest(message: string) {
  return NextResponse.json({ ok: false, error: message }, { status: 400 });
}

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

async function readCategoryOrderMap() {
  if (!(await categoryOrderColumnExists())) return null;
  const rows = await prisma.$queryRaw<Array<{ id: string; order_value: number | null }>>`
    SELECT "id", "order" as order_value
    FROM "categories"
  `;
  const map = new Map<string, number>();
  rows.forEach((row) => map.set(row.id, Number(row.order_value ?? 0)));
  return map;
}

function sortCategoriesWithOrder<T extends { id: string; blockId: string | null; parentId: string | null; description: string }>(
  items: T[],
  orderMap: Map<string, number> | null
) {
  return [...items].sort((a, b) => {
    const blockCompare = String(a.blockId ?? "").localeCompare(String(b.blockId ?? ""));
    if (blockCompare !== 0) return blockCompare;
    const parentCompare = String(a.parentId ?? "").localeCompare(String(b.parentId ?? ""));
    if (parentCompare !== 0) return parentCompare;
    const orderCompare = (orderMap?.get(a.id) ?? readCategoryOrderFromI18n((a as any).descriptionI18n)) - (orderMap?.get(b.id) ?? readCategoryOrderFromI18n((b as any).descriptionI18n));
    if (orderCompare !== 0) return orderCompare;
    return (a.description ?? "").localeCompare(b.description ?? "");
  });
}

function readCategoryOrderFromI18n(i18n: unknown) {
  if (!i18n || typeof i18n !== "object") return 0;
  const raw = (i18n as Record<string, unknown>)[CATEGORY_ORDER_META_KEY];
  const value = Number(raw ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function normalizeTaxonomyType(input: unknown) {
  const raw = String(input ?? "").trim().toLowerCase();
  if (["", "default", "inherit", "predeterminado"].includes(raw)) return "";
  if (["voluntariado", "voluntario", "voluntariados", "destino", "destinos"].includes(raw)) return "categoria";
  return raw;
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
  if (Number.isFinite(Number(order))) next[CATEGORY_ORDER_META_KEY] = String(Number(order));
  if (visibleInCard !== undefined && visibleInCard !== null) next[CATEGORY_VISIBLE_IN_CARD_META_KEY] = visibleInCard ? "true" : "false";
  return next;
}

async function resolveInheritedTaxonomyType(parentId: string | null, blockId: string | null, seen = new Set<string>()): Promise<string | null> {
  if (parentId) {
    if (seen.has(parentId)) return null;
    seen.add(parentId);
    const parent = await prisma.category.findUnique({
      where: { id: parentId },
      select: { id: true, taxonomyType: true, parentId: true, blockId: true },
    });
    if (!parent) return null;
    const parentType = normalizeTaxonomyType(parent.taxonomyType);
    if (parentType) return parentType;
    return resolveInheritedTaxonomyType(parent.parentId ?? null, parent.blockId ?? blockId, seen);
  }

  if (!blockId) return null;
  const block = await prisma.filterGroup.findUnique({ where: { id: blockId }, select: { taxonomyType: true } });
  const blockType = normalizeTaxonomyType(block?.taxonomyType ?? "");
  return blockType || "categoria";
}

export async function GET() {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const [items, orderMap, filterGroups] = await Promise.all([
      prisma.category.findMany({ orderBy: [{ blockId: "asc" }, { parentId: "asc" }, { description: "asc" }] }),
      readCategoryOrderMap(),
      prisma.filterGroup.findMany({ select: { id: true, labelI18n: true } }),
    ]);

    const blockVisibleInCardMap = new Map<string, boolean>();
    filterGroups.forEach((group) => {
      const meta = (typeof group.labelI18n === "object" && group.labelI18n !== null ? group.labelI18n : {}) as Record<string, unknown>;
      const visibleInCard = meta.__visibleInCard === "true" || meta.__visibleInCard === true;
      blockVisibleInCardMap.set(group.id, visibleInCard);
    });

    const categoryById = new Map<string, typeof items[0]>();
    items.forEach((cat) => categoryById.set(cat.id, cat));

    const getEffectiveBlockId = (catId: string, seen = new Set<string>()): string | null => {
      if (seen.has(catId)) return null;
      seen.add(catId);
      const cat = categoryById.get(catId);
      if (!cat) return null;
      if (cat.blockId) return cat.blockId;
      if (cat.parentId) return getEffectiveBlockId(cat.parentId, seen);
      return null;
    };

    const sorted = sortCategoriesWithOrder(items, orderMap).map((item) => {
      const effectiveBlockId = getEffectiveBlockId(item.id);
      const isBlockVisible = effectiveBlockId ? blockVisibleInCardMap.get(effectiveBlockId) === true : false;
      const visibleInCard = isBlockVisible || item.isPrimaryCategory === true;
      return {
        ...item,
        order: orderMap?.get(item.id) ?? readCategoryOrderFromI18n(item.descriptionI18n),
        iconImageUrl: readCategoryIconFromI18n(item.descriptionI18n),
        cardImageUrl: readCategoryCardImageFromI18n(item.descriptionI18n),
        visibleInCard,
      };
    });
    return NextResponse.json({ ok: true, items: sorted });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message ?? "Error al listar categorías" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    const body = await req.json().catch(() => ({}));
    const descriptionI18n = (body?.descriptionI18n ?? null) as Record<string, string> | null;
    const esDescription = String(descriptionI18n?.es ?? "").trim();
    const description = [esDescription, body?.description]
      .map((v) => String(v ?? "").trim())
      .find((v) => v.length) ?? "";
    const rawTaxonomyType = normalizeTaxonomyType(body?.taxonomyType ?? "categoria");
    const parentIdRaw = body?.parentId;
    const blockIdRaw = body?.blockId;
    const parentId =
      parentIdRaw === null || parentIdRaw === undefined || parentIdRaw === ""
        ? null
        : parentIdRaw.toString();
    const blockId =
      blockIdRaw === null || blockIdRaw === undefined || blockIdRaw === ""
        ? null
        : blockIdRaw.toString();
    const isPublicVisible = body?.isPublicVisible !== false;
    const isPrimaryCategory = body?.isPrimaryCategory === true;
    const visibleInCard = isPrimaryCategory;
    const iconImageUrl = String(body?.iconImageUrl ?? "").trim() || null;
    const cardImageUrl = String(body?.cardImageUrl ?? "").trim() || null;

    if (!esDescription) return badRequest("El nombre en Español es obligatorio.");
    if (!description) return badRequest("Falta 'description'.");

    const parentCategory = parentId
      ? await prisma.category.findUnique({ where: { id: parentId }, select: { blockId: true } })
      : null;
    if(parentId && !parentCategory) return badRequest("Categoría padre no encontrada.");
    const resolvedBlockId = parentCategory?.blockId ?? blockId;
    if(resolvedBlockId && !await prisma.filterGroup.findUnique({where:{id:resolvedBlockId},select:{id:true}})) return badRequest("Bloque no encontrado.");

    const inheritedTaxonomyType = await resolveInheritedTaxonomyType(parentId, resolvedBlockId);
    const taxonomyType = !rawTaxonomyType
      ? String(inheritedTaxonomyType || "categoria").trim()
      : rawTaxonomyType;

    const existing = await prisma.category.findFirst({
      where: { description: {equals:description,mode:"insensitive"}, parentId, blockId:resolvedBlockId },
      select: { id: true },
    });
    if (existing) {
      return badRequest("Ya existe una categoría con ese nombre en ese nivel.");
    }

    const created = await prisma.category.create({
      data: {
        description,
        descriptionI18n: withCategoryIconInI18n(
          descriptionI18n ?? { es: description },
          visibleInCard ? iconImageUrl : null,
          visibleInCard ? cardImageUrl : null,
          Number(body?.order ?? 0),
          visibleInCard
        ),
        taxonomyType,
        parentId,
        blockId: resolvedBlockId,
        isPublicVisible,
        isPrimaryCategory,
      },
    });
    if (await categoryOrderColumnExists()) {
      const maxRows = await prisma.$queryRaw<Array<{ maxOrder: number | null }>>`
        SELECT MAX("order") as "maxOrder"
        FROM "categories"
        WHERE "id" <> ${created.id}
          AND (
            ("parentId" IS NULL AND ${parentId} IS NULL)
            OR "parentId" = ${parentId}
          )
          AND (
            ("blockId" IS NULL AND ${resolvedBlockId} IS NULL)
            OR "blockId" = ${resolvedBlockId}
          )
      `;
      const nextOrder = Number(maxRows[0]?.maxOrder ?? -1) + 1;
      await prisma.$executeRaw`UPDATE "categories" SET "order" = ${nextOrder} WHERE "id" = ${created.id}`;
      (created as any).order = nextOrder;
    }

    return NextResponse.json({ ok: true, item: created }, { status: 201 });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message ?? "Error al crear categoría" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { error } = await requireAdmin();
    if (error) return error;

    const url = new URL(req.url);
    const id = url.searchParams.get("id");
    if (!id) return badRequest("Falta 'id'.");

    const category = await prisma.category.findUnique({ where: { id }, select: { blockId: true } });
    if (!category) return badRequest("Categoría no encontrada.");
    if (await isPriceGroupId(category.blockId)) {
      return NextResponse.json(
        { ok: false, error: "Las categorías del bloque Precio son obligatorias y no se pueden eliminar." },
        { status: 400 }
      );
    }

    const deleted = await prisma.$transaction(async tx=>{
      const usage=await categoryUsage(tx,[id]);
      if(usage.publications||usage.applications||await tx.category.count({where:{parentId:id}})) return false;
      const current=await tx.category.findUnique({where:{id}});
      if(!current) return false;
      if(current.blockId && await tx.filterOption.count({where:{groupId:current.blockId,label:{equals:current.description,mode:"insensitive"}}})) return false;
      await tx.category.delete({where:{id}});
      return true;
    },{isolationLevel:"Serializable",timeout:30000});
    if(!deleted) return NextResponse.json({ok:false,error:"La categoría tiene referencias. Ocúltala o reasigna sus asociaciones antes de eliminarla."},{status:409});
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message ?? "Error al eliminar categoría" },
      { status: 500 }
    );
  }
}
