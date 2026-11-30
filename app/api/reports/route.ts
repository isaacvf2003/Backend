import { requireAdmin } from "@/app/api/_lib/guard";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { z } from "zod";

const ReportSchema = z.object({
  publicationId: z.string().trim().min(1),
  publicationTitle: z.string().trim().nullable().optional(),
  reason: z.string().trim().min(1),
  details: z.string().trim().nullable().optional(),
  fullName: z.string().trim().min(1),
  email: z.preprocess(
    (val) => (typeof val === "string" && val.trim() ? val.trim().toLowerCase() : null),
    z.string().email().nullable().optional()
  ),
  contact: z.string().trim().optional(),
});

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
    const body = await req.json();
    const parsed = ReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { publicationId, publicationTitle = null, reason, details = null, fullName, email = null, contact: bodyContact } = parsed.data;
    const contact = bodyContact || email || "";

    if (!contact) {
      return NextResponse.json({ ok: false, error: "Se requiere un medio de contacto o email válido" }, { status: 400 });
    }

    const payload = {
      publicationId,
      publicationTitle,
      reason,
      details,
      fullName,
      contact,
      email,
    };

    const item = await prisma.report.create({ data: payload });
    return NextResponse.json({ ok: true, item });
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo enviar la denuncia" }, { status: 500 });
  }
}
