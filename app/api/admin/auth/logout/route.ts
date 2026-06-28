import { NextResponse } from "next/server";
import { ensureSameOriginRequest } from "@/app/api/_lib/auth";
import { clearAdminCookie } from "@/app/api/_lib/auth";

export async function POST() {
  await ensureSameOriginRequest();
  await clearAdminCookie();
  return NextResponse.json({ ok: true });
}
