import { NextResponse } from "next/server";
import {
  consumeProviderPortalMagicLink,
  getFrontendBaseUrl,
  getPortalCookieOptions,
  getProviderPortalCookieName,
  getProviderPortalSession,
  signProviderPortalSession,
  verifyProviderPortalResumeToken,
} from "@/app/api/_lib/providerPortal";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function buildRedirectUrl(
  status: "ok" | "invalid",
  params?: { action?: "resume_submission"; submissionId?: string },
) {
  const baseUrl = getFrontendBaseUrl();
  const redirectUrl = new URL(`${baseUrl || ""}/panel-oferente`);
  redirectUrl.searchParams.set("portal_status", status);
  if (params?.action) redirectUrl.searchParams.set("portal_action", params.action);
  if (params?.submissionId) redirectUrl.searchParams.set("submission_id", params.submissionId);
  return redirectUrl.toString();
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = String(url.searchParams.get("token") ?? "").trim();
  const resumeToken = String(url.searchParams.get("resume") ?? "").trim();

  // If the user already has an active session cookie on their browser, redirect to panel without error
  const activeSession = await getProviderPortalSession();
  if (activeSession?.email) {
    return NextResponse.redirect(buildRedirectUrl("ok"));
  }

  if (!token) {
    return NextResponse.redirect(buildRedirectUrl("invalid"));
  }

  const email = await consumeProviderPortalMagicLink(token);
  if (!email) {
    return NextResponse.redirect(buildRedirectUrl("invalid"));
  }

  let resumeParams: { action?: "resume_submission"; submissionId?: string } | undefined;
  if (resumeToken) {
    const resumePayload = verifyProviderPortalResumeToken(resumeToken);
    if (!resumePayload || resumePayload.email !== email) {
      return NextResponse.redirect(buildRedirectUrl("invalid"));
    }
    resumeParams = {
      action: "resume_submission",
      submissionId: resumePayload.submissionId,
    };
  }

  const sessionToken = signProviderPortalSession(email);
  const response = NextResponse.redirect(buildRedirectUrl("ok", resumeParams));
  response.cookies.set(getProviderPortalCookieName(), sessionToken, {
    ...getPortalCookieOptions(),
    maxAge: 15 * 24 * 60 * 60,
  });
  return response;
}
