import { NextResponse } from "next/server";
import { readProviderFormSettings } from "@/app/lib/providerFormSettings";
export const dynamic="force-dynamic";
export async function GET() {
  try { return NextResponse.json({ok:true,...await readProviderFormSettings()},{headers:{"Cache-Control":"no-store"}}); }
  catch { return NextResponse.json({ok:false},{status:503,headers:{"Cache-Control":"no-store"}}); }
}
