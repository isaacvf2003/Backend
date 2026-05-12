import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";

export async function GET() {
  try {
    const items = await prisma.passportSelection.findMany({ orderBy: { createdAt: "desc" }, take: 5000 });
    return NextResponse.json({ ok: true, items });
  } catch {
    return NextResponse.json({ ok: true, items: [] });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const country = String(body?.country ?? "").trim();
    if (!country) return NextResponse.json({ ok: false, error: "country requerido" }, { status: 400 });
    const item = await prisma.passportSelection.create({ data: { country } });
    return NextResponse.json({ ok: true, item });
  } catch {
    return NextResponse.json({ ok: true, item: null });
  }
}
