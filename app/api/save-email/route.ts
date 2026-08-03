import { prisma } from "@/app/lib/prisma";
import { NextResponse } from "next/server";
import { sendMiPlanEmail } from "@/app/api/_lib/adminMail";
import { z } from "zod";

const SaveEmailSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  locale: z.string().optional().default("es"),
  name: z.string().trim().optional(),
  source: z.string().trim().toLowerCase().optional().default("newsletter"),
  items: z.array(
    z.object({
      title: z.string().trim().optional(),
      priceLabel: z.string().nullable().optional(),
      note: z.string().nullable().optional(),
      detailUrl: z.string().nullable().optional(),
      imageUrl: z.string().nullable().optional(),
      contacts: z.array(
        z.object({
          label: z.string().nullable().optional(),
          href: z.string().nullable().optional(),
        })
      ).optional(),
    })
  ).optional(),
});

export async function POST(request: Request) {
  try {
    const jsonBody = await request.json();
    const parsed = SaveEmailSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Datos de solicitud inválidos" }, { status: 400 });
    }

    const { email, locale, name: recipientName = "", source, items: planItems = [] } = parsed.data;

    const record = await prisma.emails.upsert({
      where: { email },
      update: {},
      create: { email },
    });

    if (source === "mi_plan" && planItems.length) {
      await sendMiPlanEmail({
        email,
        locale,
        recipientName,
        items: planItems.map((item) => ({
          title: String(item?.title ?? "").trim(),
          priceLabel: item?.priceLabel ?? "",
          note: item?.note ?? "",
          detailUrl: item?.detailUrl ?? "",
          imageUrl: item?.imageUrl ?? "",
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
        message: error instanceof Error ? error.message : "unknown",
      },
      { status: 500 },
    );
  }
}
