import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
const CATEGORY_ICON_META_KEY = "__iconImageUrl";
const CATEGORY_CARD_IMAGE_META_KEY = "__cardImageUrl";
const CATEGORY_ORDER_META_KEY = "__order";
const CATEGORY_VISIBLE_IN_CARD_META_KEY = "__visibleInCard";

async function readCategoryOrderMap() {
  try {
    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'categories'
        AND column_name = 'order'
    `;
    if (!columns.length) return null;
    const rows = await prisma.$queryRaw<Array<{ id: string; order_value: number | null }>>`
      SELECT "id", "order" as order_value
      FROM "categories"
    `;
    const map = new Map<string, number>();
    rows.forEach((row) => map.set(row.id, Number(row.order_value ?? 0)));
    return map;
  } catch {
    try {
      const tableInfo = await prisma.$queryRaw<Array<{ name: string }>>`PRAGMA table_info("categories")`;
      if (!tableInfo.some((column) => column.name === "order")) return null;
      const rows = await prisma.$queryRaw<Array<{ id: string; order_value: number | null }>>`SELECT "id", [order] as order_value FROM "categories"`;
      const map = new Map<string, number>();
      rows.forEach((row) => map.set(row.id, Number(row.order_value ?? 0)));
      return map;
    } catch {
      return null;
    }
  }
}

function readCategoryOrderFromI18n(i18n: unknown) {
  if (!i18n || typeof i18n !== "object") return 0;
  const raw = (i18n as Record<string, unknown>)[CATEGORY_ORDER_META_KEY];
  const value = Number(raw ?? 0);
  return Number.isFinite(value) ? value : 0;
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
let cachedCategoriesResponse: { items: any[]; tree: any[] } | null = null;
let cachedCategoriesTimestamp = 0;
const CACHE_TTL = 30000; // 30 seconds

export async function GET() {
  const nowTime = Date.now();
  if (cachedCategoriesResponse && nowTime - cachedCategoriesTimestamp < CACHE_TTL) {
    return NextResponse.json(cachedCategoriesResponse, {
      headers: {
        "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=30",
      },
    });
  }

  const [items, orderMap, filterGroups] = await Promise.all([
    prisma.category.findMany({
      orderBy: [{ blockId: "asc" }, { parentId: "asc" }, { description: "asc" }],
    }),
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

  const sorted = [...items]
    .sort((a, b) => {
      const blockCompare = String(a.blockId ?? "").localeCompare(String(b.blockId ?? ""));
      if (blockCompare !== 0) return blockCompare;
      const parentCompare = String(a.parentId ?? "").localeCompare(String(b.parentId ?? ""));
      if (parentCompare !== 0) return parentCompare;
      const orderCompare = (orderMap?.get(a.id) ?? readCategoryOrderFromI18n(a.descriptionI18n)) - (orderMap?.get(b.id) ?? readCategoryOrderFromI18n(b.descriptionI18n));
      if (orderCompare !== 0) return orderCompare;
      return (a.description || "").localeCompare(b.description || "");
    })
    .map((item) => {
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

  const byId = new Map<string, any>();
  const roots: any[] = [];
  for (const c of sorted) byId.set(c.id, { ...c, children: [] });

  for (const c of sorted) {
    const node = byId.get(c.id);
    if (c.parentId && byId.has(c.parentId)) byId.get(c.parentId).children.push(node);
    else roots.push(node);
  }

  const responseData = { items: sorted, tree: roots };
  cachedCategoriesResponse = responseData;
  cachedCategoriesTimestamp = nowTime;

  return NextResponse.json(responseData, {
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=30",
    },
  });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const descriptionI18n = (body?.descriptionI18n ?? null) as Record<string, string> | null;
  const description = String(descriptionI18n?.es ?? body?.description ?? "").trim();
  const taxonomyType = String(body?.taxonomyType ?? "").trim();
  const parentId = body?.parentId ? String(body.parentId) : null;
  const isPublicVisible = body?.isPublicVisible !== false;
  const isPrimaryCategory = body?.isPrimaryCategory === true;
  const visibleInCard = isPrimaryCategory;
  const iconImageUrl = String(body?.iconImageUrl ?? "").trim() || null;
  const cardImageUrl = String(body?.cardImageUrl ?? "").trim() || null;

  if (!description || !taxonomyType) {
    return NextResponse.json(
      { error: "description y taxonomyType son requeridos" },
      { status: 400 }
    );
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
      isPublicVisible,
      isPrimaryCategory,
    },
  });

  cachedCategoriesResponse = null;

  return NextResponse.json({ item: created }, { status: 201 });
}
