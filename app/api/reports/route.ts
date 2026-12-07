import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";
import { requireAdmin } from "@/app/api/_lib/guard";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { z } from "zod";

const ReportSchema = z.object({
  publicationId: z.string().trim().min(1).max(120),
  publicationTitle: z.string().trim().max(250).nullable().optional(),
  reason: z.string().trim().min(1).max(200),
  details: z.string().trim().max(3000).nullable().optional(),
  fullName: z.string().trim().min(1).max(120),
  email: z.preprocess(
    (val) => (typeof val === "string" && val.trim() ? val.trim().toLowerCase() : null),
    z.string().max(254).email().nullable().optional()
  ),
  contact: z.string().trim().max(254).optional(),
});

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const items = await prisma.report.findMany({ orderBy: { createdAt: "desc" }, take: 500 });
    return NextResponse.json({ ok: true, items });
  } catch {
    return NextResponse.json({ok:false,error:"No se pudieron cargar las denuncias."},{status:503});
  }
}

export async function POST(req: Request) {
  try {
    const large=rejectLargeRequest(req,12000);if(large)return large;
    const limited=await rateLimitShared(req,"report",5,60000)??await rateLimitSharedGlobal("report",100,60000);if(limited)return limited;
    const raw=await req.text();if(raw.length>12000)return NextResponse.json({ok:false},{status:413});
    const body=JSON.parse(raw);
    const parsed = ReportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { publicationId, publicationTitle = null, reason, details = null, fullName, email = null, contact: bodyContact } = parsed.data;
    const contact = bodyContact || email || "";

    if (!contact) {
      return NextResponse.json({ ok: false, error: "Se requiere un medio de contacto o email válido" }, { status: 400 });
    }

    const publication=await prisma.publication.findUnique({where:{id:publicationId},select:{id:true,title:true,status:true}});
    if(!publication||publication.status!=="active")return NextResponse.json({ok:false,error:"Publicación no disponible."},{status:404});
    const payload = {
      publicationId,
      publicationTitle: publication.title,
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
