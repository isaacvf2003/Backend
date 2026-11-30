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
import { consumeActiveAdminCodes, createAdminCode } from "@/app/api/_lib/adminCodes";
import { sendAdminPasswordResetCode } from "@/app/api/_lib/adminMail";
import { rateLimitShared } from "@/app/api/_lib/security";

const BodySchema = z.object({
  email: z.string().email(),
});

export async function POST(req: Request) {
  try {
    const limited = await rateLimitShared(req, "admin_request_reset", 4, 60_000);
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

    await consumeActiveAdminCodes(admin.id);
    await createAdminCode({ adminId: admin.id, codeHash, expiresAt });

    await sendAdminPasswordResetCode({ email: admin.email, code });

    return NextResponse.json({
      ok: true,
      message: `Te enviamos un codigo al correo. Vence en ${getPasswordResetWindowMinutes()} minutos.`,
    });
  } catch (error: any) {
    console.error("[admin-request-reset] Request failed", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo enviar el codigo." },
      { status: 400 }
    );
  }
}
