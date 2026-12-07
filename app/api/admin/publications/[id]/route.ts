import { publicationListResponse } from "@/app/lib/publicationListMedia";
import { NextResponse } from "next/server";
import prisma from "@/app/lib/prisma";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { requireAdmin } from "@/app/api/_lib/guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Ctx) {
  const guard = await requireAdmin(request);
  if (guard.error) return guard.error;

  const { id } = await context.params;
  const item = await prisma.publication.findUnique({
    where: { id },
    include: {
      filterOptions: {
        include: { filterOption: true },
      },
    },
  });

  if (!item) {
    return NextResponse.json({ ok: false, error: "Publicación no encontrada." }, { status: 404 });
  }

  if (new URL(request.url).searchParams.get("media") === "compact") {
    return publicationListResponse({ ok: true, item });
  }
  return NextResponse.json({ ok: true, item });
}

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
