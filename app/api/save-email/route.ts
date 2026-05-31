import { prisma } from "@/app/lib/prisma";
import { NextResponse } from "next/server";
import { sendMiPlanEmail } from "@/app/api/_lib/adminMail";

type PlanMailItem = {
  title?: string;
  priceLabel?: string | null;
  note?: string | null;
  detailUrl?: string | null;
  imageUrl?: string | null;
  contacts?: Array<{ label?: string | null; href?: string | null }>;
};

function normalizeEmail(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const email = normalizeEmail(body?.email);
    const locale = String(body?.locale ?? "es");
    const recipientName = String(body?.name ?? "").trim();
    const source = String(body?.source ?? "newsletter").trim().toLowerCase();
    const planItems = Array.isArray(body?.items) ? (body.items as PlanMailItem[]) : [];

    if (!email || !isValidEmail(email)) {
      return NextResponse.json({ ok: false, error: "Email is required" }, { status: 400 });
    }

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
