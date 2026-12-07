import { handlePaymentNotification } from "@/app/api/_lib/paymentNotification";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export async function POST(req: Request) {
  return handlePaymentNotification(req);
}
