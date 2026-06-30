import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getAdminFromCookie } from "@/app/api/_lib/auth";
import { ensureSameOriginOrInternal, rateLimitShared, rejectBotSubmission, rejectLargeRequest } from "@/app/api/_lib/security";

async function requireAdminAccess() {
  const admin = await getAdminFromCookie();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

export async function GET() {
  try {
    const unauthorized = await requireAdminAccess();
    if (unauthorized) return unauthorized;

    const items = await prisma.report.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
    return NextResponse.json({ ok: true, items });
  } catch {
    return NextResponse.json({ ok: true, items: [] });
  }
}

export async function POST(req: Request) {
  try {
    await ensureSameOriginOrInternal(req);

    const tooLarge = rejectLargeRequest(req, 16 * 1024);
    if (tooLarge) return tooLarge;

    const limited = await rateLimitShared(req, "reports-public-post", 6, 60_000);
    if (limited) return limited;

    const body = await req.json();
    const botRejected = rejectBotSubmission(req, body);
    if (botRejected) return botRejected;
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
