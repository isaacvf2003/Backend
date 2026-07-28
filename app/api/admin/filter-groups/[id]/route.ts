import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { isPriceGroupId } from "@/app/lib/ensurePriceBlock";

type Params = { params: { id: string } };

export async function PATCH(req: Request, { params }: Params) {
  const body = (await req.json().catch(() => ({}))) as Partial<{
    label: string;
    labelI18n: Record<string, string> | null;
    taxonomyType: string;
    imageUrl: string | null;
    isProfileBlock: boolean;
    isPublicVisible: boolean;
    visibleInCard: boolean;
    type: "multi" | "single" | "range";
    order: number;
  }>;

  // Persist block-level visibleInCard inside labelI18n as a meta key.
  let mergedLabelI18n = body.labelI18n ?? undefined;
  if (body.visibleInCard !== undefined) {
    const existing = await prisma.filterGroup.findUnique({ where: { id: params.id }, select: { labelI18n: true } });
    const base = (typeof existing?.labelI18n === "object" && existing.labelI18n !== null ? existing.labelI18n : {}) as Record<string, string>;
    const next = { ...base, ...(mergedLabelI18n ?? {}), __visibleInCard: body.visibleInCard ? "true" : "false" };
    mergedLabelI18n = next;
  }

  const updated = await prisma.filterGroup.update({
    where: { id: params.id },
    data: {
      label: body.label,
      labelI18n: mergedLabelI18n,
      taxonomyType: body.taxonomyType,
      imageUrl: body.imageUrl ?? undefined,
      isProfileBlock: body.isProfileBlock,
      isPublicVisible: body.isPublicVisible,
      type: body.type,
      order: body.order,
    },
  });

  return NextResponse.json(updated);
}

export async function DELETE(_req: Request, { params }: Params) {
  if (await isPriceGroupId(params.id)) {
    return NextResponse.json({ ok: false, error: "El bloque Precio es obligatorio y no se puede eliminar." }, { status: 400 });
  }

  await prisma.filterGroup.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
