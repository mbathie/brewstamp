import { NextResponse } from "next/server";
import { getMerchant } from "@/lib/auth";
import { billingProvider } from "@/lib/paypal";

// Every customer-facing PayPal billing route: owner only, PayPal must be the
// active provider (or the shop already bills through it).
export async function requireOwner() {
  const merchant = await getMerchant();
  if (!merchant) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (merchant.role !== "owner") {
    return {
      error: NextResponse.json({ error: "Only the shop owner can manage billing." }, { status: 403 }),
    };
  }
  return { merchant };
}

// The "Upgrade with PayPal" redirect checkout sits beside the Stripe button
// whatever BILLING_PROVIDER says. Off unless PAYPAL_WALLET=on: the live PayPal
// account must first be allowed to save a PayPal account for repeat charges
// (as of 2026-12-08 it refuses with NOT_ENABLED_TO_VAULT_PAYMENT_SOURCE, so
// the order can't even be created). Turn it on once PayPal enables that.
export function paypalWalletEnabled(): boolean {
  return process.env.PAYPAL_WALLET === "on" && !!process.env.PAYPAL_CLIENT_ID && !!process.env.PAYPAL_CLIENT_SECRET;
}

export function paypalEnabled(): boolean {
  return billingProvider() === "paypal" && !!process.env.PAYPAL_CLIENT_ID;
}
