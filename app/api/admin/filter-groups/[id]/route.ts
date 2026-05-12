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
    type: "multi" | "single" | "range";
    order: number;
  }>;

  const updated = await prisma.filterGroup.update({
    where: { id: params.id },
    data: {
      label: body.label,
      labelI18n: body.labelI18n ?? undefined,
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
