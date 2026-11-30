import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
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
  const body = (await req.json().catch(() => ({}))) as {
    label?: string;
    labelI18n?: Record<string, string> | null;
    value?: string;
    order?: number;
    parentId?: string | null;
  };

  const updated = await prisma.filterOption.update({
    where: { id },
    data: {
      label: body.label,
      labelI18n: body.labelI18n ?? undefined,
      value: body.value,
      order: body.order,
      parentId: body.parentId,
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
  await prisma.filterOption.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
