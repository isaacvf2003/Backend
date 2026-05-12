import { NextResponse } from "next/server";
import countryList from "@/components/countryList";

export async function GET() {
  return NextResponse.json({ ok: true, items: countryList });
}
