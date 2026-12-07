import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { isPriceGroupId } from "@/app/lib/ensurePriceBlock";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    await ensureSameOriginRequest();
  } catch {
    return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
  }
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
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

  let mergedLabelI18n = body.labelI18n ?? undefined;
  if (body.visibleInCard !== undefined) {
    const existing = await prisma.filterGroup.findUnique({ where: { id }, select: { labelI18n: true } });
    const base = (typeof existing?.labelI18n === "object" && existing.labelI18n !== null ? existing.labelI18n : {}) as Record<string, string>;
    const next = { ...base, ...(mergedLabelI18n ?? {}), __visibleInCard: body.visibleInCard ? "true" : "false" };
    mergedLabelI18n = next;
  }

  const updated = await prisma.filterGroup.update({
    where: { id },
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
  try {
    await ensureSameOriginRequest();
  } catch {
    return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
  }
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await params;
  if (await isPriceGroupId(id)) {
    return NextResponse.json({ ok: false, error: "El bloque Precio es obligatorio y no se puede eliminar." }, { status: 400 });
  }

  const deleted=await prisma.$transaction(async tx=>{
    if(await tx.category.count({where:{blockId:id}})||await tx.filterOption.count({where:{groupId:id}})) return false;
    await tx.filterGroup.delete({where:{id}});return true;
  },{isolationLevel:"Serializable"});
  if(!deleted) return NextResponse.json({ok:false,error:"El bloque tiene categorías u opciones. Ocúltalo o reasigna sus referencias antes de eliminarlo."},{status:409});
  return NextResponse.json({ ok: true });
}
