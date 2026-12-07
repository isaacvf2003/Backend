import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { ensurePriceBlock } from "@/app/lib/ensurePriceBlock";

function parseRange(value: string) {
  const match = String(value ?? "").trim().match(/^(\d+)\s*-\s*(\d+)$/);
  if (!match) return null;
  const min = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

export const dynamic = "force-dynamic";

function fixSpanishAccentDisplay(label: string) {
  const trimmed = String(label ?? "").trim();
  const lower = trimmed.toLowerCase();
  if (lower === "que incluye") return "Qué incluye";
  if (lower === "basica") return "Básica";
  if (lower === "ingles") return "Inglés";
  return trimmed.replace(/^(¿|¡)(\p{L})/u, (_, mark, letter) => mark + letter.toUpperCase());
}

export async function GET() {
  await ensurePriceBlock();
  const groups = await prisma.filterGroup.findMany({
    where: { isProfileBlock: false, isPublicVisible: true },
    orderBy: { order: "asc" },
    include: {
      options: {
        orderBy: [{ order: "asc" }, { label: "asc" }],
      },
    },
  });

  const normalized = groups.map((g) => {
    const meta = (typeof g.labelI18n === "object" && g.labelI18n !== null ? g.labelI18n : {}) as Record<string, unknown>;
    const visibleInCard = meta.__visibleInCard === "true" || meta.__visibleInCard === true;
    const fixedOptions = (g.options ?? []).map((opt) => ({
      ...opt,
      label: fixSpanishAccentDisplay(opt.label),
      ...(opt.labelI18n && typeof opt.labelI18n === "object" && typeof (opt.labelI18n as Record<string, unknown>).es === "string"
        ? {
            labelI18n: {
              ...(opt.labelI18n as Record<string, unknown>),
              es: fixSpanishAccentDisplay(String((opt.labelI18n as Record<string, unknown>).es)),
            },
          }
        : {}),
    }));
    const baseGroup = {
      ...g,
      label: fixSpanishAccentDisplay(g.label),
      ...(g.labelI18n && typeof g.labelI18n === "object" && typeof (g.labelI18n as Record<string, unknown>).es === "string"
        ? {
            labelI18n: {
              ...(g.labelI18n as Record<string, unknown>),
              es: fixSpanishAccentDisplay(String((g.labelI18n as Record<string, unknown>).es)),
            },
          }
        : {}),
      options: fixedOptions,
      visibleInCard,
    };
    if (g.key !== "price") return baseGroup;

    const mandatoryPresets = [
      { value: "150000-250000", label: "ARS 150.000 - 250.000", order: 10 },
      { value: "250000-350000", label: "ARS 250.000 - 350.000", order: 20 },
      { value: "350000-650000", label: "ARS 350.000 - 650.000", order: 30 },
      { value: "800000+", label: "+800.000", order: 40 },
      { value: "negotiable", label: "Precio a convenir", order: 50 },
    ];

    const existingValues = new Set(g.options.map((opt) => String(opt.value ?? "").trim().toLowerCase()));
    const mergedOptions = [
      ...g.options,
      ...mandatoryPresets
        .filter((preset) => !existingValues.has(preset.value.toLowerCase()))
        .map((preset, index) => ({
          id: `virtual-price-${preset.value}-${index}`,
          groupId: g.id,
          value: preset.value,
          label: preset.label,
          labelI18n: null,
          parentId: null,
          order: preset.order,
        })),
    ].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.label ?? "").localeCompare(String(b.label ?? "")));

    const ranges = mergedOptions
      .map((opt) => parseRange(opt.value))
      .filter((opt): opt is { min: number; max: number } => Boolean(opt));

    const min = ranges.length ? Math.min(...ranges.map((r) => r.min)) : 0;
    const max = ranges.length ? Math.max(...ranges.map((r) => r.max)) : 1000000;

    return { ...baseGroup, options: mergedOptions, min, max };
  });

  const responseData = { ok: true, groups: normalized };

  return NextResponse.json(responseData, {
    headers: {
      "Cache-Control": "no-store, must-revalidate",
    },
  });
}
