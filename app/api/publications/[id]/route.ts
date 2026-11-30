import { NextResponse } from "next/server";

import { prisma } from "@/app/lib/prisma";
import { extractPublicationIdFromParam } from "@/app/lib/publicationSlug";

import { getAdminFromCookie } from "@/app/api/_lib/auth";
import { publicPublication, isPublicPublication } from "@/app/lib/publicPublication";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Ctx = { params: Promise<{ id: string }> };

const publicationDetailInclude = {
  filterOptions: {
    include: {
      filterOption: {
        include: {
          group: {
            select: { taxonomyType: true },
          },
        },
      },
    },
  },
} as const;

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await Promise.resolve(ctx.params);
  const rawId = String(id ?? "").trim();

  let item = rawId
    ? await prisma.publication.findUnique({
        where: { id: rawId },
        include: publicationDetailInclude,
      })
    : null;

  if (!item && rawId.includes("-")) {
    const extractedId = extractPublicationIdFromParam(rawId);
    if (extractedId && extractedId !== rawId) {
      item = await prisma.publication.findUnique({
        where: { id: extractedId },
        include: publicationDetailInclude,
      });
    }
  }

  const admin = await getAdminFromCookie(_req);
  if (!item || (!admin && !isPublicPublication(item))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ item: publicPublication(item) }, { headers: { "Cache-Control": "private, no-store" } });
}
