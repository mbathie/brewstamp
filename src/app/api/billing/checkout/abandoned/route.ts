import { NextResponse } from "next/server";
import { auth, getMerchant } from "@/lib/auth";
import { isAdminEmail } from "@/lib/impersonation";

// Why an owner backed out of Stripe Checkout. Keep in step with the chips on
// the billing page.
const REASONS = ["just_looking", "not_ready", "price", "currency", "payment_method", "other"] as const;

// The billing page calls this when an owner comes back from Stripe Checkout
// without paying: once with how long they were away, and again if they answer
// the "what stopped you?" prompt. It only writes log lines, which pair with
// "[Billing] checkout started" so a bounce no longer looks like a page view.
export async function POST(req: Request) {
  const merchant = await getMerchant();
  if (!merchant) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (merchant.role !== "owner") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const plan = /^[a-z0-9_]{1,30}$/.test(String(body.plan)) ? String(body.plan) : "unknown";
  const interval = body.interval === "year" ? "year" : "month";
  const provider = body.provider === "paypal" ? "paypal" : "stripe";
  const who = `shop="${merchant.shop.name}" id=${merchant.shop._id} plan=${plan}/${interval} provider=${provider}`;

  // The admin, including while viewing as a merchant, is skipped.
  if (isAdminEmail((await auth())?.user?.email)) {
    return NextResponse.json({ ok: true });
  }

  if (typeof body.reason === "string") {
    const reason = (REASONS as readonly string[]).includes(body.reason) ? body.reason : "other";
    const note = String(body.note ?? "").replace(/[\r\n"]+/g, " ").trim().slice(0, 300);
    console.log(`[Billing] checkout feedback ${who} reason=${reason}${note ? ` note="${note}"` : ""}`);
  } else {
    const secs = Number(body.seconds);
    const after = Number.isFinite(secs) && secs >= 0 ? `${Math.min(Math.round(secs), 86_400)}s` : "?";
    const via = body.via === "link" ? "link" : "back";
    console.log(`[Billing] checkout abandoned ${who} after=${after} via=${via}`);
  }

  return NextResponse.json({ ok: true });
}
