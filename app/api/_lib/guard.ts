import { NextResponse } from "next/server";
import { getAdminFromCookie } from "./auth";

export async function requireAdmin() {
  const admin = await getAdminFromCookie();
  if (!admin) {
    return { admin: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  return { admin, error: null };
}
