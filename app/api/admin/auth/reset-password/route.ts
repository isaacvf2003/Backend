import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/app/lib/prisma";
import { ensureSameOriginRequest, hashPassword, hashResetCode, isAllowedAdminEmail } from "@/app/api/_lib/auth";
import { consumeAdminCode, findValidAdminCode } from "@/app/api/_lib/adminCodes";

const BodySchema = z.object({
  email: z.string().email(),
  code: z.string().length(6),
  password: z.string().min(10),
});

export async function POST(req: Request) {
  try {
    await ensureSameOriginRequest();
    const { email, code, password } = BodySchema.parse(await req.json());
    const normalizedEmail = email.trim().toLowerCase();

    const admin = await prisma.admin.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true },
    });

    if (!admin || !isAllowedAdminEmail(admin.email)) {
      return NextResponse.json({ ok: false, error: "Codigo o correo invalido." }, { status: 400 });
    }

    const resetCode = await findValidAdminCode({
      adminId: admin.id,
      codeHash: hashResetCode(code),
    });

    if (!resetCode) {
      return NextResponse.json({ ok: false, error: "Codigo o correo invalido." }, { status: 400 });
    }

    await prisma.admin.update({
      where: { id: admin.id },
      data: { passwordHash: await hashPassword(password) },
    });
    await consumeAdminCode(resetCode.id);

    return NextResponse.json({ ok: true, message: "Contrasena actualizada correctamente." });
  } catch (error: any) {
    console.error("[admin-reset-password] Reset failed", error);
    return NextResponse.json(
      { ok: false, error: "No se pudo cambiar la contrasena." },
      { status: 400 }
    );
  }
}
