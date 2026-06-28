import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/app/lib/prisma";
import {
  createPasswordResetCode,
  ensureSameOriginRequest,
  getPasswordResetExpiry,
  getPasswordResetWindowMinutes,
  hashResetCode,
  isAllowedAdminEmail,
} from "@/app/api/_lib/auth";
import { sendAdminPasswordResetCode } from "@/app/api/_lib/adminMail";
import { rateLimit, rejectLargeRequest } from "@/app/api/_lib/security";

const BodySchema = z.object({
  email: z.string().email(),
});

export async function POST(req: Request) {
  try {
    const tooLarge = rejectLargeRequest(req, 16 * 1024);
    if (tooLarge) return tooLarge;
    const limited = rateLimit(req, "admin-reset-request", 5, 15 * 60 * 1000);
    if (limited) return limited;
    await ensureSameOriginRequest();
    const { email } = BodySchema.parse(await req.json());
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await prisma.admin.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true },
    });

    if (!admin || !isAllowedAdminEmail(admin.email)) {
      return NextResponse.json({
        ok: true,
        message: "Si el correo existe, te enviaremos un codigo para cambiar la contrasena.",
      });
    }

    const code = createPasswordResetCode();
    const codeHash = hashResetCode(code);
    const expiresAt = getPasswordResetExpiry();

    await prisma.$transaction([
      prisma.adminPasswordResetCode.updateMany({
        where: {
          adminId: admin.id,
          consumedAt: null,
        },
        data: { consumedAt: new Date() },
      }),
      prisma.adminPasswordResetCode.create({
        data: {
          adminId: admin.id,
          codeHash,
          expiresAt,
        },
      }),
    ]);

    await sendAdminPasswordResetCode({ email: admin.email, code });

    return NextResponse.json({
      ok: true,
      message: `Te enviamos un codigo al correo. Vence en ${getPasswordResetWindowMinutes()} minutos.`,
    });
  } catch (error: any) {
    return NextResponse.json(
      { ok: false, error: error?.message ?? "No se pudo enviar el codigo." },
      { status: 400 }
    );
  }
}
