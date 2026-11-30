import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";

export async function GET() {
  try {
    const publications = await prisma.publication.findMany({
      select: { id: true, title: true, fields: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 5000,
    });
    const items = publications
      .map((pub) => {
        const fields = pub.fields && typeof pub.fields === "object" ? (pub.fields as Record<string, unknown>) : {};
        const analytics = fields.analytics && typeof fields.analytics === "object" ? fields.analytics : null;
        return analytics ? { publicationId: pub.id, title: pub.title, analytics, updatedAt: pub.updatedAt } : null;
      })
      .filter(Boolean);
    return NextResponse.json({ ok: true, items });
  } catch {
    return NextResponse.json({ ok: true, items: [] });
  }
}
