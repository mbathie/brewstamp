import { NextResponse } from "next/server";
import { Subscription } from "@/models";
import { LIVE_SUB_STATUSES, type BillingInterval, type PlanSlug } from "@/lib/plans";
import { getPlanCatalog } from "@/lib/plan-catalog";
import { createWalletOrder, PayPalError } from "@/lib/paypal";
import { describe, priceFor, CURRENCY } from "@/lib/paypal-billing";
import { paypalWalletEnabled, requireOwner } from "../../_shared";

// "Upgrade with PayPal": create an order and hand back PayPal's own checkout
// page for the owner to sign in and approve. Nothing is charged until they
// come back through ../return.
// Body: { plan: 'pro'|'plus', interval: 'month'|'year' }
export async function POST(req: Request) {
  const auth = await requireOwner();
  if ("error" in auth) return auth.error;
  if (!paypalWalletEnabled()) {
    return NextResponse.json({ error: "PayPal checkout is not available." }, { status: 400 });
  }
  const { merchant } = auth;

  const body = (await req.json().catch(() => ({}))) as { plan?: string; interval?: string };
  const catalog = await getPlanCatalog();
  const plan = catalog.bySlug(body.plan || "");
  if (!plan || plan.slug === "free" || !catalog.isOnSale(plan)) {
    return NextResponse.json({ error: "Plan must be a paid tier (pro or plus)" }, { status: 400 });
  }
  const slug = plan.slug as Exclude<PlanSlug, "free">;
  const interval: BillingInterval = body.interval === "year" ? "year" : "month";

  // A live subscription (on either provider) changes plan via /api/billing/switch.
  const existing = await Subscription.findOne({ shop: merchant.shop._id });
  if (existing && (LIVE_SUB_STATUSES as readonly string[]).includes(existing.status)) {
    return NextResponse.json({ error: "You already have an active subscription. Switch plans instead." }, { status: 400 });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const amountCents = priceFor(catalog, slug, interval);
  try {
    const order = await createWalletOrder({
      amountCents,
      currency: CURRENCY,
      description: describe(catalog, slug, interval, merchant.shop.name),
      customId: `${merchant.shop._id}:${slug}:${interval}:initial`,
      returnUrl: `${appUrl}/api/billing/paypal/wallet/return`,
      cancelUrl: `${appUrl}/dashboard/billing?cancelled=1`,
    });
    // Pairs with the "[Billing] page view" line, like the Stripe one.
    console.log(`[Billing] checkout started shop="${merchant.shop.name}" id=${merchant.shop._id} plan=${slug}/${interval} provider=paypal order=${order.id}`);
    return NextResponse.json({ url: order.approveUrl });
  } catch (err) {
    console.error(`[PayPal] wallet order failed shop=${merchant.shop._id} plan=${slug}/${interval}:`, err instanceof PayPalError ? `${err.status} issue=${err.issue} ${err.message}` : err);
    return NextResponse.json({ error: "Could not start PayPal checkout. Please try again." }, { status: 502 });
  }
}
