// Shared contract: keep this module in sync between frontend and backend.
export const FORM_LOCALES = ["es", "en", "pt", "it"] as const;
export type FormLocale = typeof FORM_LOCALES[number];
export type ProviderQuestion = {
  blockId: string;
  sourceBlockIds: string[];
  includeCategoryIds: string[];
  excludeCategoryIds: string[];
  labelI18n: Partial<Record<FormLocale, string>>;
  selection: "single" | "multiple";
};
export type FormCatalogCategory = {
  id: string;
  description: string;
  descriptionI18n?: unknown;
  taxonomyType?: string | null;
  parentId?: string | null;
  blockId?: string | null;
  isPublicVisible?: boolean | null;
  isPrimaryCategory?: boolean | null;
  order?: number | null;
};
export type FormCatalogBlock = {
  id?: string | null;
  key?: string | null;
  label?: string | null;
  labelI18n?: unknown;
  type?: string | null;
  taxonomyType?: string | null;
  isPublicVisible?: boolean | null;
  isProfileBlock?: boolean | null;
  order?: number | null;
};
export function normalized(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}
const INHERIT = new Set(["", "default", "inherit", "predeterminado"]);
const GENERAL = new Set(["categoria", "categorias", "category", "categories", "filtro", "filter"]);
const SPECIAL = new Set(["actividad", "actividades", "activity", "activities", "modalidad", "modalidades", "modality", "modalities", "idioma", "idiomas", "language", "languages", "tipo", "tipos", "type", "types", "tipo perfil", "tipoperfil", "profile type", "profile_type", "prestacion", "prestaciones", "price", "precio"]);
export function catalogForForm(categories: FormCatalogCategory[], blocks: FormCatalogBlock[]) {
  const byId = new Map(categories.map(c => [c.id, c]));
  const byBlock = new Map(blocks.filter(b => b.id).map(b => [String(b.id), b]));
  const eligibleBlocks = blocks.filter(b => b.id && b.isPublicVisible !== false && b.isProfileBlock !== true &&
    b.type !== "range" && !SPECIAL.has(normalized(b.key)) && !SPECIAL.has(normalized(b.label)) &&
    (GENERAL.has(normalized(b.taxonomyType)) || INHERIT.has(normalized(b.taxonomyType))));
  const eligibleBlockIds = new Set(eligibleBlocks.map(b => String(b.id)));
  function resolve(c: FormCatalogCategory) {
    let cursor: FormCatalogCategory | undefined = c;
    let blockId = "";
    let type = "";
    const seen = new Set<string>();
    while (cursor) {
      if (seen.has(cursor.id) || cursor.isPublicVisible === false || cursor.isPrimaryCategory === true) return null;
      seen.add(cursor.id);
      if (!blockId && cursor.blockId) blockId = cursor.blockId;
      const own = normalized(cursor.taxonomyType);
      if (!type && !INHERIT.has(own)) type = own;
      if (!cursor.parentId) break;
      const parent = byId.get(cursor.parentId);
      if (!parent) return null;
      cursor = parent;
    }
    if (!eligibleBlockIds.has(blockId)) return null;
    if (!type) {
      const blockType = normalized(byBlock.get(blockId)?.taxonomyType);
      type = INHERIT.has(blockType) ? "categoria" : blockType;
    }
    return GENERAL.has(type) ? { blockId, type } : null;
  }
  // Legacy submissions still store category descriptions. Do not offer ambiguous
  // text references even when they happen to have different IDs.
  const nameCounts = new Map<string, number>();
  for (const c of categories) {
    const name = normalized(c.description);
    if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const eligibleCategories = categories.flatMap(c => {
    const resolved = resolve(c);
    return resolved && c.description.trim() && nameCounts.get(normalized(c.description)) === 1
      ? [{ ...c, effectiveBlockId: resolved.blockId, effectiveTaxonomy: resolved.type }]
      : [];
  }).sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0) || a.description.localeCompare(b.description));
  return { blocks: eligibleBlocks, categories: eligibleCategories };
}
export function defaultProviderQuestion(blockId: string): ProviderQuestion {
  return { blockId, sourceBlockIds: [blockId], includeCategoryIds: [], excludeCategoryIds: [], labelI18n: {}, selection: "multiple" };
}
export function localLabel(value: unknown, locale: FormLocale, fallback: string) {
  const map = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const chosen = map[locale];
  return typeof chosen === "string" && chosen.trim() ? chosen.trim() : fallback;
}
export function buildProviderQuestions(categories: FormCatalogCategory[], blocks: FormCatalogBlock[], settings: ProviderQuestion[], locale: FormLocale) {
  const catalog = catalogForForm(categories, blocks);
  const saved = new Map(settings.map(q => [q.blockId, q]));
  const assignedOrder = new Map(settings.map((q, index) => [q.blockId, index]));
  return [...catalog.blocks].sort((a, b) => {
    const aa = assignedOrder.get(String(a.id)), bb = assignedOrder.get(String(b.id));
    if (aa !== undefined && bb !== undefined) return aa - bb;
    if (aa !== undefined) return -1;
    if (bb !== undefined) return 1;
    return Number(a.order ?? 0) - Number(b.order ?? 0);
  }).map(block => {
    const id = String(block.id);
    const q = saved.get(id) ?? defaultProviderQuestion(id);
    const source = new Set(q.sourceBlockIds), include = new Set(q.includeCategoryIds), exclude = new Set(q.excludeCategoryIds);
    const options = catalog.categories
      .filter(c => !exclude.has(c.id) && (source.has(c.effectiveBlockId) || include.has(c.id)))
      .map(c => ({ id: c.id, blockId: c.effectiveBlockId, value: c.description, label: localLabel(c.descriptionI18n, locale, c.description) }));
    const label = localLabel(q.labelI18n, locale, localLabel(block.labelI18n, locale, block.label || block.key || ""));
    return { key: id, label, options, selection: q.selection };
  }).filter(q => q.label && q.options.length);
}
