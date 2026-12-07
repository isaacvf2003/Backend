import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";
import { requireAdmin } from "@/app/api/_lib/guard";
import { NextResponse } from "next/server";
import { getDashboardHistoryPayload, recordDestinationSearch } from "@/app/api/_lib/dashboardHistory";
import { z } from "zod";

const DestinationSearchSchema = z.object({
  destinationCountry: z.string().trim().min(1).max(120),
  passportCountry: z.string().trim().max(120).optional().default(""),
  category: z.string().trim().max(120).optional().default(""),
  source: z.string().trim().max(120).optional().default("search"),
});

export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const payload = await getDashboardHistoryPayload();
    return NextResponse.json({ ok: true, items: payload.destinationSearches });
  } catch {
    return NextResponse.json({ok:false,error:"No se pudieron cargar los datos."},{status:503});
  }
}

export async function POST(req: Request) {
  try {
    const large=rejectLargeRequest(req,4096);if(large)return large;
    const limited=await rateLimitShared(req,"destination-search",40,60000)??await rateLimitSharedGlobal("destination-search",4000,60000);if(limited)return limited;
    const raw=await req.text();if(raw.length>4096)return NextResponse.json({ok:false},{status:413});
    const body=JSON.parse(raw);
    const parsed = DestinationSearchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { destinationCountry, passportCountry, category, source } = parsed.data;
    await recordDestinationSearch({
      destinationCountry,
      passportCountry,
      category,
      source,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo guardar la búsqueda." }, { status: 500 });
  }
}
