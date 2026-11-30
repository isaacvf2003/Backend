import { NextResponse } from "next/server";
import { getAdminFromCookie } from "./auth";
import { authenticateAutomationRequest } from "./automationAuth";

export async function requireAdmin(req?: Request) {
  const automation = await authenticateAutomationRequest(req);
  if (automation.kind === "error") {
    return { admin: null, error: automation.response, isAutomation: false as const };
  }
  if (automation.kind === "authorized") {
    return { admin: automation.actor, error: null, isAutomation: true as const };
  }

  const admin = await getAdminFromCookie(req);
  if (!admin) {
    return { admin: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }), isAutomation: false as const };
  }
  return { admin, error: null, isAutomation: false as const };
}
