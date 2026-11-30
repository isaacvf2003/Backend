import { NextResponse } from "next/server";
import prisma from "@/app/lib/prisma";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_: Request, context: Ctx) {
  try {
    await ensureSameOriginRequest();
  } catch {
    return NextResponse.json({ ok: false, error: "Origen no autorizado." }, { status: 403 });
  }
  const { error } = await requireAdmin();
  if (error) return error;

  const { id } = await context.params;
  await prisma.publication.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
