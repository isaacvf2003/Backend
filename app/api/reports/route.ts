import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { requireAdmin } from "@/app/api/_lib/guard";
import { rateLimit, rejectLargeRequest } from "@/app/api/_lib/security";

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const items = await prisma.report.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
    return NextResponse.json({ ok: true, items });
  } catch {
    return NextResponse.json({ ok: true, items: [] });
  }
}

export async function POST(req: Request) {
  try {
    const tooLarge = rejectLargeRequest(req, 32 * 1024);
    if (tooLarge) return tooLarge;
    const limited = rateLimit(req, "reports-create", 8, 10 * 60 * 1000);
    if (limited) return limited;
    const body = await req.json();
    const reason = String(body?.reason ?? "").trim();
    const email = String(body?.email ?? "").trim() || null;
    const contact = String(body?.contact ?? "").trim() || email || "";
    const payload = {
      publicationId: String(body?.publicationId ?? "").trim(),
      publicationTitle: String(body?.publicationTitle ?? "").trim() || null,
      reason,
      details: String(body?.details ?? "").trim().slice(0, 4000) || null,
      fullName: String(body?.fullName ?? "").trim().slice(0, 160),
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
