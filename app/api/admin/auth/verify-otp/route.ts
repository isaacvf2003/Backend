import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest, hashResetCode, isAllowedAdminEmail, setAdminCookie, verifyAdminLoginOtpToken } from "@/app/api/_lib/auth";

const BodySchema = z.object({
  otpToken: z.string().min(20),
  code: z.string().regex(/^\d{6}$/),
});

export async function POST(req: Request) {
  try {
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

    const otp = await prisma.adminPasswordResetCode.findFirst({
      where: {
        adminId: admin.id,
        codeHash: hashResetCode(code),
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!otp) {
      return NextResponse.json({ ok: false, error: "Codigo invalido o vencido." }, { status: 400 });
    }

    await prisma.$transaction([
      prisma.adminPasswordResetCode.update({
        where: { id: otp.id },
        data: { consumedAt: new Date() },
      }),
      prisma.adminPasswordResetCode.updateMany({
        where: {
          adminId: admin.id,
          consumedAt: null,
        },
        data: { consumedAt: new Date() },
      }),
    ]);

    await setAdminCookie({ adminId: admin.id, email: admin.email, role: admin.role });

    return NextResponse.json({ ok: true, admin: { id: admin.id, email: admin.email, role: admin.role } });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo verificar el codigo." },
      { status: 400 },
    );
  }
}
