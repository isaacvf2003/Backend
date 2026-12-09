import { prisma } from "@/app/lib/prisma";
import { catalogForForm, FORM_LOCALES, type ProviderQuestion } from "@/app/lib/providerFormConfig";
import { randomUUID } from "node:crypto";

const KEY = "provider_form_questions_v1";
const MAX_QUESTIONS = 60;
const MAX_IDS = 400;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_config");
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) throw new Error("invalid_config");
  return value;
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_IDS) throw new Error("invalid_config");
  return [...new Set(value.map(id))];
}
export function parseProviderQuestions(value: unknown): ProviderQuestion[] {
  if (!Array.isArray(value) || value.length > MAX_QUESTIONS) throw new Error("invalid_config");
  const seen = new Set<string>();
  return value.map(item => {
    const q = object(item), blockId = id(q.blockId);
    if (seen.has(blockId)) throw new Error("invalid_config");
    seen.add(blockId);
    const rawLabels = object(q.labelI18n);
    const labelI18n: ProviderQuestion["labelI18n"] = {};
    for (const locale of FORM_LOCALES) {
      const text = rawLabels[locale];
      if (text === undefined) continue;
      if (typeof text !== "string" || text.length > 160) throw new Error("invalid_config");
      if (text.trim()) labelI18n[locale] = text.trim();
    }
    if (q.selection !== "single" && q.selection !== "multiple") throw new Error("invalid_config");
    return { blockId, sourceBlockIds: ids(q.sourceBlockIds), includeCategoryIds: ids(q.includeCategoryIds), excludeCategoryIds: ids(q.excludeCategoryIds), labelI18n, selection: q.selection };
  });
}
export async function readProviderFormConfig(): Promise<{ questions: ProviderQuestion[]; revision: string | null }> {
  const exists = await prisma.$queryRaw<Array<{ name: string | null }>>`SELECT to_regclass('admin_settings')::text AS name`;
  if (!exists[0]?.name) return { questions: [], revision: null };
  const rows = await prisma.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM admin_settings WHERE key = ${KEY} LIMIT 1`;
  if (!rows.length) return { questions: [], revision: null };
  const stored = object(rows[0].value);
  return { questions: parseProviderQuestions(stored.questions), revision: id(stored.revision) };
}
export async function saveProviderFormConfig(questions: ProviderQuestion[], expectedRevision: string | null) {
  const [categories, blocks] = await Promise.all([
    prisma.category.findMany({ select: { id: true, description: true, parentId: true, blockId: true, taxonomyType: true, isPrimaryCategory: true, isPublicVisible: true } }),
    prisma.filterGroup.findMany({ select: { id: true, key: true, label: true, taxonomyType: true, type: true, isProfileBlock: true, isPublicVisible: true } }),
  ]);
  const catalog = catalogForForm(categories, blocks);
  const blockIds = new Set(catalog.blocks.map(b => String(b.id)));
  const categoryIds = new Set(catalog.categories.map(c => c.id));
  for (const q of questions) {
    if (!blockIds.has(q.blockId) || q.sourceBlockIds.some(b => !blockIds.has(b)) ||
      [...q.includeCategoryIds, ...q.excludeCategoryIds].some(c => !categoryIds.has(c))) {
      throw new Error("stale_catalog");
    }
  }
  await prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS admin_settings (key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  const revision = randomUUID();
  const serialized = JSON.stringify({ questions, revision });
  const changed = expectedRevision === null
    ? await prisma.$executeRaw`INSERT INTO admin_settings (key,value,updated_at) VALUES (${KEY},CAST(${serialized} AS jsonb),NOW()) ON CONFLICT (key) DO NOTHING`
    : await prisma.$executeRaw`UPDATE admin_settings SET value=CAST(${serialized} AS jsonb),updated_at=NOW() WHERE key=${KEY} AND value->>'revision'=${expectedRevision}`;
  if (!changed) throw new Error("stale_revision");
  return { questions, revision };
}
