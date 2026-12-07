import { NextResponse } from "next/server";
import { getMerchant } from "@/lib/auth";
import { ShopMembership } from "@/models";
import { type BillingInterval, type PlanSlug } from "@/lib/plans";
import { getPlanCatalog } from "@/lib/plan-catalog";
import { captureOrder, captureOf, getOrder, PayPalError, vaultOf, withVaultId } from "@/lib/paypal";
import { activateFromCapture } from "@/lib/paypal-billing";
import { paypalWalletEnabled } from "../../_shared";

// PayPal sends the owner's browser here (?token=<order id>) once they have
// approved the payment on PayPal's page. Take the money, keep the approval on
// file for renewals, activate the plan, then land them on the billing page.
// Safe to load twice: a completed order is not captured again, and
// activateFromCapture is idempotent on the order id.
export async function GET(req: Request) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin;
  const back = (params: string) => NextResponse.redirect(`${appUrl}/dashboard/billing?${params}`);
  const failed = (code: string) => back(`paypal_error=${code}`);

  const orderId = new URL(req.url).searchParams.get("token");
  const merchant = await getMerchant();
  if (!merchant) return NextResponse.redirect(`${appUrl}/login`);
  if (!orderId || !/^[A-Z0-9]{8,40}$/.test(orderId) || !paypalWalletEnabled()) return failed("invalid");

  try {
    const pre = await getOrder(orderId);
    // custom_id was stamped at creation: <shop id>:<plan>:<interval>:initial
    const [shopId, planSlug, intervalRaw] = String((pre as any).purchase_units?.[0]?.custom_id ?? "").split(":");
    const owns = shopId && (await ShopMembership.exists({ user: merchant.user._id, shop: shopId, role: "owner" }));
    const plan = (await getPlanCatalog()).bySlug(planSlug || "");
    if (!owns || !plan || plan.slug === "free") {
      console.warn(`[PayPal] wallet return rejected order=${orderId} user=${merchant.user._id} custom_id shop=${shopId || "-"} plan=${planSlug || "-"}`);
      return failed("invalid");
    }
    const slug = plan.slug as Exclude<PlanSlug, "free">;
    const interval: BillingInterval = intervalRaw === "year" ? "year" : "month";

    if (pre.status !== "APPROVED" && pre.status !== "COMPLETED") {
      // Came back without approving (or the approval lapsed).
      console.warn(`[PayPal] wallet return not approved shop=${shopId} order=${orderId} status=${pre.status}`);
      return failed("not_approved");
    }
    let order = pre.status === "COMPLETED" ? pre : await captureOrder(orderId);
    const cap = captureOf(order);
    if (!cap || cap.status !== "COMPLETED") {
      console.error(
        `[PayPal] wallet capture not completed shop=${shopId} order=${orderId} plan=${slug}/${interval} order_status=${order.status} capture_status=${cap?.status ?? "-"} reason=${JSON.stringify((cap as any)?.status_details ?? null)}`,
      );
      return failed(cap?.status === "PENDING" ? "pending" : "declined");
    }
    order = await withVaultId(order, `wallet shop=${shopId}`);
    const amountCents = Math.round(parseFloat(cap.amount?.value ?? "0") * 100);
    console.log(`[PayPal] wallet capture ok shop=${shopId} order=${orderId} plan=${slug}/${interval} capture=${cap.id} amount=${amountCents} saved=${vaultOf(order)?.id ? "yes" : "no"}`);
    await activateFromCapture({ shopId, order, slug, interval, amountCents });
    return back("success=1");
  } catch (err) {
    console.error(`[PayPal] wallet return failed order=${orderId}:`, err instanceof PayPalError ? `${err.status} issue=${err.issue} ${err.message}` : err);
    const declined = err instanceof PayPalError && (err.issue === "INSTRUMENT_DECLINED" || err.issue === "PAYER_ACTION_REQUIRED");
    return failed(declined ? "declined" : "error");
  }
}
