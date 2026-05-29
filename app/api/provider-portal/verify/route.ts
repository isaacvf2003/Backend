import { NextResponse } from "next/server";
import {
  consumeProviderPortalMagicLink,
  getFrontendBaseUrl,
  getProviderPortalCookieName,
  getProviderPortalCookieOptions,
  signProviderPortalSession,
} from "@/app/api/_lib/providerPortal";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function buildRedirectUrl(status: "ok" | "invalid") {
  const baseUrl = getFrontendBaseUrl();
  const fallback = `${baseUrl || ""}/panel-oferente?portal_status=${status}`;
  return fallback;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = String(url.searchParams.get("token") ?? "").trim();
  if (!token) {
    return NextResponse.redirect(buildRedirectUrl("invalid"));
  }

  const email = await consumeProviderPortalMagicLink(token);
  if (!email) {
    return NextResponse.redirect(buildRedirectUrl("invalid"));
  }

  const response = NextResponse.redirect(buildRedirectUrl("ok"));
  response.cookies.set(getProviderPortalCookieName(), signProviderPortalSession(email), {
    ...getProviderPortalCookieOptions(),
    maxAge: 60 * 60 * 24 * 15,
  });
  return response;
}
