import { NextResponse } from "next/server";
import { readOferenteDestinationConfig } from "@/app/api/_lib/oferenteDestinations";

export async function GET() {
  const config = await readOferenteDestinationConfig();
  return NextResponse.json({ ok: true, ...config });
}

