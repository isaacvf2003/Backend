import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { getAllowedAdminEmails } from "@/app/lib/adminSecurity";
import { requireAdmin } from "@/app/api/_lib/guard";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const allowedEmails = getAllowedAdminEmails();
    const allAdmins = await prisma.admin.findMany({
      select: {
        id: true,
        email: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return NextResponse.json({
      ok: true,
      allowedEmailsInConfig: allowedEmails,
      allAdminsInDb: allAdmins,
    });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
