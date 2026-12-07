// Thin PayPal REST client for card billing (Advanced Credit and Debit Card
// Payments + Vault). No SDK — the surface we use is small and the official
// Node SDK lags the v2 Orders / v3 Vault APIs.
//
// Env:
//   PAYPAL_ENV            sandbox | live            (default sandbox)
//   PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET          REST app credentials
//   NEXT_PUBLIC_PAYPAL_CLIENT_ID                     same client id, for the JS SDK
//   PAYPAL_WEBHOOK_ID                                for webhook signature checks
//   BILLING_PROVIDER      paypal | stripe            which provider NEW checkouts use

export type BillingProvider = "stripe" | "paypal";

export function billingProvider(): BillingProvider {
  return process.env.BILLING_PROVIDER === "paypal" ? "paypal" : "stripe";
}

export function paypalEnv(): "sandbox" | "live" {
  return process.env.PAYPAL_ENV === "live" ? "live" : "sandbox";
}

const API_BASE = () =>
  paypalEnv() === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";

export class PayPalError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
  // PayPal's structured issue code ("INSTRUMENT_DECLINED", …), if any.
  get issue(): string | null {
    const b = this.body as { details?: Array<{ issue?: string }>; name?: string } | null;
    return b?.details?.[0]?.issue ?? b?.name ?? null;
  }
}

// ── OAuth ─────────────────────────────────────────────────────────────────

let tokenCache: { token: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string> {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token;
  const id = process.env.PAYPAL_CLIENT_ID;
  const secret = process.env.PAYPAL_CLIENT_SECRET;
  if (!id || !secret) throw new Error("PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET not set");
  const res = await fetch(`${API_BASE()}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!res.ok || !json.access_token) throw new PayPalError("PayPal auth failed", res.status, json);
  tokenCache = { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return tokenCache.token;
}

async function api<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  opts?: { requestId?: string }
): Promise<T> {
  const token = await accessToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  // Idempotency key — a retried renewal must never double-charge.
  if (opts?.requestId) headers["PayPal-Request-Id"] = opts.requestId;
  const started = Date.now();
  const res = await fetch(`${API_BASE()}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  // One line per PayPal call, kept 7 days in the server log (server-log.ts).
  // PayPal-Debug-Id is what PayPal support and the developer dashboard's
  // event log search on, so a failed checkout can be traced from here.
  const debugId = res.headers.get("paypal-debug-id") || json?.debug_id || "-";
  const ms = Date.now() - started;
  if (!res.ok) {
    const msg = json?.details?.[0]?.description || json?.message || `PayPal ${method} ${path} → ${res.status}`;
    console.error(
      `[PayPal API] ${method} ${path} ${res.status} ${ms}ms debug_id=${debugId} issue=${json?.details?.[0]?.issue ?? json?.name ?? "-"} body=${JSON.stringify(json)?.slice(0, 1500)}`,
    );
    throw new PayPalError(msg, res.status, json);
  }
  console.log(`[PayPal API] ${method} ${path} ${res.status} ${ms}ms debug_id=${debugId}${json?.status ? ` status=${json.status}` : ""}`);
  return json as T;
}

// ── Orders (v2) ───────────────────────────────────────────────────────────

export interface PayPalCardSummary {
  brand?: string;
  last4?: string;
  expiry?: string;
}

export interface PayPalOrder {
  id: string;
  status: string;
  purchase_units?: Array<{
    payments?: { captures?: Array<{ id: string; status: string; amount?: { value: string; currency_code: string } }> };
  }>;
  payment_source?: {
    card?: {
      brand?: string;
      last_digits?: string;
      expiry?: string;
      attributes?: { vault?: { id?: string; status?: string; customer?: { id?: string } } };
    };
    // A PayPal account (the redirect checkout), as opposed to a card.
    paypal?: {
      email_address?: string;
      account_id?: string;
      attributes?: { vault?: { id?: string; status?: string; customer?: { id?: string } } };
    };
  };
}

// What a saved payment method is: a card (Card Fields) or a PayPal account
// (the redirect checkout). Decides which payment_source a renewal charges.
export type VaultSource = "card" | "paypal";

export const money = (cents: number, currency = "USD") => ({
  currency_code: currency.toUpperCase(),
  value: (cents / 100).toFixed(2),
});

// First charge from the billing page: the JS SDK's Card Fields attach the
// card to this order at submit time; ON_SUCCESS vaults it once the capture
// clears. Returns the order id the SDK needs.
// ── 3-D Secure ─────────────────────────────────────────────────────────────

export type ScaMethod = "SCA_ALWAYS" | "SCA_WHEN_REQUIRED";

// US time zones. Outside these, 3-D Secure is always requested: PayPal's risk
// screen refused a London shop's UK Revolut card as "suspected fraud" (9500)
// on 2026-09-28 with no 3DS performed, and a cardholder who has approved the
// payment in their banking app is far less likely to be refused that way.
// UK/EU/AU cards are built around that step; US issuers mostly aren't, so US
// shops keep PayPal's default of only when required. The card's own country
// isn't known until PayPal sees it, so the shop's location stands in for it.
const US_TIMEZONES = new Set([
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
  "America/Phoenix", "America/Anchorage", "America/Adak", "America/Boise",
  "America/Detroit", "America/Juneau", "America/Sitka", "America/Metlakatla",
  "America/Yakutat", "America/Nome", "America/Menominee", "Pacific/Honolulu",
  "America/Puerto_Rico", "US/Eastern", "US/Central", "US/Mountain", "US/Pacific",
]);
export function scaFor(timezone?: string | null): ScaMethod {
  if (!timezone) return "SCA_ALWAYS";
  if (US_TIMEZONES.has(timezone) || /^America\/(Indiana|Kentucky|North_Dakota)\//.test(timezone)) return "SCA_WHEN_REQUIRED";
  return "SCA_ALWAYS";
}

/**
 * The 3-D Secure outcome on an approved order, and whether to go ahead.
 * Refuses only an explicit failure or rejection by the card's bank
 * (authentication_status N or R); everything else continues and PayPal's
 * own risk checks decide. The summary goes in the server log.
 */
export function threeDsVerdict(order: PayPalOrder): { ok: boolean; summary: string } {
  const r = (order as any).payment_source?.card?.authentication_result;
  if (!r) return { ok: true, summary: "3ds=none" };
  const tds = r.three_d_secure || {};
  const summary = `3ds liability=${r.liability_shift ?? "-"} enrolled=${tds.enrollment_status ?? "-"} auth=${tds.authentication_status ?? "-"}`;
  return { ok: !["N", "R"].includes(tds.authentication_status), summary };
}

export async function createCardOrder(opts: {
  amountCents: number;
  currency: string;
  description: string;
  customId: string; // our reference (shop id + plan) — echoed on the capture
  vault: boolean;
  sca: ScaMethod;
}): Promise<{ id: string }> {
  return api("POST", "/v2/checkout/orders", {
    intent: "CAPTURE",
    purchase_units: [
      {
        amount: money(opts.amountCents, opts.currency),
        description: opts.description.slice(0, 127),
        custom_id: opts.customId.slice(0, 127),
      },
    ],
    payment_source: {
      card: {
        attributes: {
          ...(opts.vault ? { vault: { store_in_vault: "ON_SUCCESS" } } : {}),
          verification: { method: opts.sca },
        },
      },
    },
  });
}

// ── PayPal account checkout (redirect) ─────────────────────────────────
// The owner is sent to PayPal's own page, signs in to their PayPal account
// and approves there; no payment details pass through us. `vault` asks PayPal
// to keep the approval on file so renewals can be charged the same way as a
// saved card (chargeVault with source "paypal"). PayPal sends the owner back
// to returnUrl with ?token=<order id>, or to cancelUrl if they back out.
export async function createWalletOrder(opts: {
  amountCents: number;
  currency: string;
  description: string;
  customId: string;
  returnUrl: string;
  cancelUrl: string;
}): Promise<{ id: string; approveUrl: string }> {
  const order = await api<{ id: string; links?: Array<{ rel: string; href: string }> }>("POST", "/v2/checkout/orders", {
    intent: "CAPTURE",
    purchase_units: [
      {
        amount: money(opts.amountCents, opts.currency),
        description: opts.description.slice(0, 127),
        custom_id: opts.customId.slice(0, 127),
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: "Brewstamp",
          user_action: "PAY_NOW",
          shipping_preference: "NO_SHIPPING",
          payment_method_preference: "IMMEDIATE_PAYMENT_REQUIRED",
          return_url: opts.returnUrl,
          cancel_url: opts.cancelUrl,
        },
        attributes: { vault: { store_in_vault: "ON_SUCCESS", usage_type: "MERCHANT" } },
      },
    },
  });
  const approveUrl = order.links?.find((l) => l.rel === "payer-action" || l.rel === "approve")?.href;
  if (!approveUrl) throw new PayPalError("PayPal did not return a checkout link", 502, order);
  return { id: order.id, approveUrl };
}

export async function captureOrder(orderId: string): Promise<PayPalOrder> {
  return api("POST", `/v2/checkout/orders/${orderId}/capture`, {});
}

// ── Save a card without charging it ────────────────────────────────────
// The live account isn't enabled for the standalone Vault v3 API (setup
// tokens return NOT_AUTHORIZED), but Orders with `vault.store_in_vault:
// ON_SUCCESS` are. So "save card" = a 1.00 AUTHORIZE-intent order (a hold,
// never captured), vault on success, then void the authorization. The
// customer may see a pending 1.00 that drops off within a few days.
export const VERIFY_CENTS = 100;

export async function createVerifyOrder(opts: { currency: string; customId: string; description: string; sca: ScaMethod }): Promise<{ id: string }> {
  return api("POST", "/v2/checkout/orders", {
    intent: "AUTHORIZE",
    purchase_units: [
      {
        amount: money(VERIFY_CENTS, opts.currency),
        description: opts.description.slice(0, 127),
        custom_id: opts.customId.slice(0, 127),
      },
    ],
    payment_source: {
      card: {
        attributes: {
          vault: { store_in_vault: "ON_SUCCESS" },
          verification: { method: opts.sca },
        },
      },
    },
  });
}

export interface PayPalAuthorizedOrder extends PayPalOrder {
  purchase_units?: Array<{
    custom_id?: string;
    payments?: {
      captures?: Array<{ id: string; status: string; amount?: { value: string; currency_code: string } }>;
      authorizations?: Array<{ id: string; status: string }>;
    };
  }>;
}

export async function authorizeOrder(orderId: string): Promise<PayPalAuthorizedOrder> {
  return api("POST", `/v2/checkout/orders/${orderId}/authorize`, {});
}

export async function voidAuthorization(authorizationId: string): Promise<void> {
  try {
    await api("POST", `/v2/payments/authorizations/${authorizationId}/void`, {});
  } catch (e) {
    // Already voided/expired is fine; anything else should be visible.
    if (!(e instanceof PayPalError && (e.status === 422 || e.status === 404))) throw e;
  }
}

// Authorize + vault + void, returning the vault details. Throws if the card
// was declined or didn't vault.
type VaultInfo = { id?: string; status?: string; customer?: { id?: string } } | undefined;
export const vaultOf = (order: PayPalOrder): VaultInfo =>
  order.payment_source?.card?.attributes?.vault ?? order.payment_source?.paypal?.attributes?.vault;

/**
 * PayPal can finish saving ("vaulting") a card a moment after it answers the
 * authorize/capture call: the response says vault status APPROVED with no id,
 * and the id only appears on the order shortly after. Treating that as a
 * failure told a StampyStamp merchant (2026-09-30) "card verified but was not
 * saved" twice, while PayPal had in fact saved the card both times. So when the
 * id is missing, re-read the order a few times before giving up.
 */
export async function withVaultId<T extends PayPalOrder>(order: T, tag: string): Promise<T> {
  const v = vaultOf(order);
  if (v?.id) return order;
  const delays = [500, 1000, 1500, 2500, 3500]; // ~9s in total
  for (const ms of delays) {
    await new Promise((r) => setTimeout(r, ms));
    const again = (await getOrder(order.id)) as T;
    const vv = vaultOf(again);
    console.log(`[PayPal] ${tag} order=${order.id} waiting for saved card: vault_status=${vv?.status ?? "-"} id=${vv?.id ? "yes" : "no"} after ${ms}ms`);
    if (vv?.id) {
      // Keep the payment results from the original response; take the vault.
      const merged = { ...order, payment_source: (again as any).payment_source } as T;
      return merged;
    }
  }
  console.error(`[PayPal] ${tag} order=${order.id} card never vaulted (last status ${v?.status ?? "-"})`);
  return order;
}

export async function verifyAndVaultCard(orderId: string): Promise<{
  vaultId: string;
  customerId?: string;
  card: PayPalCardSummary;
}> {
  const approved = await getOrder(orderId);
  const tds = threeDsVerdict(approved);
  console.log(`[PayPal] verify order=${orderId} ${tds.summary}`);
  if (!tds.ok) {
    throw new PayPalError("Your bank couldn't verify this card. Please try again, or use a different card.", 402, approved);
  }
  const authorized = await authorizeOrder(orderId);
  const auth = authorized.purchase_units?.[0]?.payments?.authorizations?.[0];
  console.log(
    `[PayPal] verify order=${orderId} auth=${auth?.id ?? "-"} auth_status=${auth?.status ?? "-"} vault_status=${vaultOf(authorized)?.status ?? "-"} vault_id=${vaultOf(authorized)?.id ? "yes" : "no"}`,
  );
  // Only an approved hold needs releasing; voiding a DENIED one just errors.
  if (auth?.id && auth.status === "CREATED") await voidAuthorization(auth.id);
  if (!auth || !["CREATED", "CAPTURED", "VOIDED", "PENDING"].includes(auth.status)) {
    throw new PayPalError(`Card verification ${auth?.status ?? authorized.status ?? "failed"}`, 402, authorized);
  }
  const order = await withVaultId(authorized, "verify");
  const vault = vaultOf(order);
  if (!vault?.id) {
    throw new PayPalError("Card verified but was not saved — please try again", 502, order);
  }
  return { vaultId: vault.id, customerId: vault.customer?.id, card: cardSummaryOf(order) };
}

export async function getOrder(orderId: string): Promise<PayPalOrder> {
  return api("GET", `/v2/checkout/orders/${orderId}`);
}

// Merchant-initiated charge against a vaulted card (renewals, upgrades). An
// order created with a vault_id is processed immediately — no capture step.
// `requestId` makes the call idempotent for 72h: the same key returns the
// same order instead of charging twice.
export async function chargeVault(opts: {
  vaultId: string;
  amountCents: number;
  currency: string;
  description: string;
  customId: string;
  requestId: string;
  /** Default "card". "paypal" when the saved method is a PayPal account. */
  source?: VaultSource;
}): Promise<PayPalOrder> {
  const order = await api<PayPalOrder>(
    "POST",
    "/v2/checkout/orders",
    {
      intent: "CAPTURE",
      purchase_units: [
        {
          amount: money(opts.amountCents, opts.currency),
          description: opts.description.slice(0, 127),
          custom_id: opts.customId.slice(0, 127),
        },
      ],
      payment_source: {
        [opts.source === "paypal" ? "paypal" : "card"]: {
          vault_id: opts.vaultId,
          stored_credential: {
            payment_initiator: "MERCHANT",
            payment_type: "RECURRING",
            usage: "SUBSEQUENT",
          },
        },
      },
    },
    { requestId: opts.requestId }
  );
  // Belt and braces: some flows leave the order APPROVED rather than
  // COMPLETED; capture it so the money actually moves.
  if (order.status === "APPROVED") return captureOrder(order.id);
  return order;
}

export function captureOf(order: PayPalOrder) {
  return order.purchase_units?.[0]?.payments?.captures?.[0] ?? null;
}

export function cardSummaryOf(order: PayPalOrder): PayPalCardSummary {
  const c = order.payment_source?.card;
  return { brand: c?.brand, last4: c?.last_digits, expiry: c?.expiry };
}

export async function refundCapture(captureId: string, amountCents?: number, currency = "USD") {
  return api<{ id: string; status: string }>(
    "POST",
    `/v2/payments/captures/${captureId}/refund`,
    amountCents == null ? {} : { amount: money(amountCents, currency) }
  );
}

// ── Vault (v3) — replacing a card without charging it ─────────────────────

// Step 1: a setup token the SDK's Card Fields fill in (createVaultSetupToken).
export async function createSetupToken(opts: { customerId?: string }): Promise<{ id: string }> {
  return api("POST", "/v3/vault/setup-tokens", {
    ...(opts.customerId ? { customer: { id: opts.customerId } } : {}),
    payment_source: {
      card: { verification_method: "SCA_WHEN_REQUIRED" },
    },
  });
}

// Step 2: after the customer approves, exchange it for a permanent token.
export interface PayPalPaymentToken {
  id: string;
  customer?: { id?: string };
  payment_source?: { card?: { brand?: string; last_digits?: string; expiry?: string } };
}
export async function createPaymentToken(setupTokenId: string): Promise<PayPalPaymentToken> {
  return api("POST", "/v3/vault/payment-tokens", {
    payment_source: { token: { id: setupTokenId, type: "SETUP_TOKEN" } },
  });
}

export async function deletePaymentToken(id: string): Promise<void> {
  try {
    await api("DELETE", `/v3/vault/payment-tokens/${id}`);
  } catch (e) {
    if (!(e instanceof PayPalError && e.status === 404)) throw e;
  }
}

// ── Webhooks ──────────────────────────────────────────────────────────────

export async function verifyWebhook(headers: Headers, rawBody: string): Promise<boolean> {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) return false;
  const res = await api<{ verification_status: string }>("POST", "/v1/notifications/verify-webhook-signature", {
    auth_algo: headers.get("paypal-auth-algo"),
    cert_url: headers.get("paypal-cert-url"),
    transmission_id: headers.get("paypal-transmission-id"),
    transmission_sig: headers.get("paypal-transmission-sig"),
    transmission_time: headers.get("paypal-transmission-time"),
    webhook_id: webhookId,
    webhook_event: JSON.parse(rawBody),
  });
  return res.verification_status === "SUCCESS";
}
