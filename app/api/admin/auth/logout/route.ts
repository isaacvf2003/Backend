import { NextResponse } from "next/server";
import { clearAdminCookie } from "@/app/api/_lib/auth";

export async function POST() {
  await clearAdminCookie();
  return NextResponse.json({ ok: true });
}
