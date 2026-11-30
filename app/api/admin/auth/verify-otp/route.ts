import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest, hashResetCode, isAllowedAdminEmail, setAdminCookie, verifyAdminLoginOtpToken } from "@/app/api/_lib/auth";
import { consumeActiveAdminCodes, consumeAdminCode, findValidAdminCode } from "@/app/api/_lib/adminCodes";
import { rateLimitShared } from "@/app/api/_lib/security";

const BodySchema = z.object({
  otpToken: z.string().min(20),
  code: z.string().regex(/^\d{6}$/),
});

export async function POST(req: Request) {
  try {
    const limited = await rateLimitShared(req, "admin_verify_otp", 8, 60_000);
    if (limited) return limited;

    await ensureSameOriginRequest();
    const { otpToken, code } = BodySchema.parse(await req.json());
    const payload = verifyAdminLoginOtpToken(otpToken);

    if (payload.purpose !== "admin-login-otp" || !payload.adminId || !payload.email) {
      return NextResponse.json({ ok: false, error: "Codigo invalido." }, { status: 400 });
    }

    const admin = await prisma.admin.findUnique({
      where: { id: payload.adminId },
      select: { id: true, email: true, role: true },
    });

    if (!admin || admin.email !== payload.email || !isAllowedAdminEmail(admin.email)) {
      return NextResponse.json({ ok: false, error: "Codigo invalido." }, { status: 400 });
    }

    const otp = await findValidAdminCode({
      adminId: admin.id,
      codeHash: hashResetCode(code),
    });

    if (!otp) {
      return NextResponse.json({ ok: false, error: "Codigo invalido o vencido." }, { status: 400 });
    }

    await consumeAdminCode(otp.id);
    await consumeActiveAdminCodes(admin.id);

    await setAdminCookie({ adminId: admin.id, email: admin.email, role: admin.role });

    return NextResponse.json({ ok: true, admin: { id: admin.id, email: admin.email, role: admin.role } });
  } catch (error) {
    console.error("[admin-verify-otp] Verification failed", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo verificar el codigo." },
      { status: 400 },
    );
  }
}
