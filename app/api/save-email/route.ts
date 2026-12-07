import { rateLimitShared, rateLimitSharedGlobal, rejectLargeRequest } from "@/app/api/_lib/security";
import { createHash } from "node:crypto";
import { prisma } from "@/app/lib/prisma";
import { NextResponse } from "next/server";
import { sendMiPlanEmail } from "@/app/api/_lib/adminMail";
import { z } from "zod";

const SaveEmailSchema = z.object({
  email: z.string().trim().max(254).toLowerCase().email(),
  locale: z.string().max(10).optional().default("es"),
  name: z.string().trim().max(120).optional(),
  source: z.string().trim().max(50).toLowerCase().optional().default("newsletter"),
  items: z.array(
    z.object({
      title: z.string().trim().max(250).optional(),
      priceLabel: z.string().max(100).nullable().optional(),
      note: z.string().max(1500).nullable().optional(),
      detailUrl: z.string().max(2048).nullable().optional(),
      imageUrl: z.string().max(2048).nullable().optional(),
      contacts: z.array(
        z.object({
          label: z.string().max(80).nullable().optional(),
          href: z.string().max(2048).nullable().optional(),
        })
      ).max(12).optional(),
    })
  ).max(30).optional(),
});

export async function POST(request: Request) {
  try {
    const oversized=rejectLargeRequest(request,96*1024);if(oversized)return oversized;
    const limited=await rateLimitShared(request,"save-email",6,60000)??await rateLimitSharedGlobal("save-email",120,60000);if(limited)return limited;
    const raw=await request.text();if(raw.length>96*1024)return NextResponse.json({ok:false,error:"Solicitud demasiado grande."},{status:413});
    const jsonBody=JSON.parse(raw);
    const parsed = SaveEmailSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { email, locale, name: recipientName = "", source, items: planItems = [] } = parsed.data;

    if(source==="mi_plan"){
      const recipientKey=createHash("sha256").update(email).digest("hex");
      const limited=await rateLimitSharedGlobal("mi-plan-recipient:"+recipientKey,3,3600000);if(limited)return limited;
    }
    const record = await prisma.emails.upsert({
      where: { email },
      update: {},
      create: { email },
    });

    // Do not allow arbitrary mail links to point at non-Travelgrin publication pages.
    const trustedDetail=(value:unknown)=>{
      try {const url=new URL(String(value??""),"https://www.travelgrin.com");return ["travelgrin.com","www.travelgrin.com"].includes(url.hostname)&&url.protocol==="https:"&&!url.username&&!url.password&&/^\/(publicacion|prestaciones)\//.test(url.pathname)?url.toString():"";}catch{return "";}
    };
    const safeImage=(value:unknown)=>{try{const url=new URL(String(value??""));return url.protocol==="https:"&&["res.cloudinary.com","www.travelgrin.com","travelgrin.com"].includes(url.hostname)&&!url.username&&!url.password?url.toString():"";}catch{return "";}};
    if (source === "mi_plan" && planItems.length) {
      await sendMiPlanEmail({
        email,
        locale,
        recipientName,
        items: planItems.map((item) => ({
          title: String(item?.title ?? "").trim(),
          priceLabel: item?.priceLabel ?? "",
          note: item?.note ?? "",
          detailUrl: trustedDetail(item?.detailUrl),
          imageUrl: safeImage(item?.imageUrl),
          contacts: Array.isArray(item?.contacts) ? item.contacts : [],
        })),
      });
    }

    return NextResponse.json({ ok: true, id: record.id }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: "Error creating email",

      },
      { status: 500 },
    );
  }
}
