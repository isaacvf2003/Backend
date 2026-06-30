import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";

export async function GET() {
  try {
    const items = await prisma.report.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
    return NextResponse.json({ ok: true, items });
  } catch {
    return NextResponse.json({ ok: true, items: [] });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const reason = String(body?.reason ?? "").trim();
    const email = String(body?.email ?? "").trim() || null;
    const contact = String(body?.contact ?? "").trim() || email || "";
    const payload = {
      publicationId: String(body?.publicationId ?? "").trim(),
      publicationTitle: String(body?.publicationTitle ?? "").trim() || null,
      reason,
      details: String(body?.details ?? "").trim() || null,
      fullName: String(body?.fullName ?? "").trim(),
      contact,
      email,
    };

    if (!payload.publicationId || !payload.reason || !payload.fullName || !payload.contact) {
      return NextResponse.json({ ok: false, error: "Campos incompletos" }, { status: 400 });
    }

    const item = await prisma.report.create({ data: payload });
    return NextResponse.json({ ok: true, item });
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo enviar la denuncia" }, { status: 500 });
  }
}
