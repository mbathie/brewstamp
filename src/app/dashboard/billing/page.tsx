"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Check,
  ChevronDown,
  Minus,
  Loader2,
  Mail,
  ExternalLink,
  AlertTriangle,
  HelpCircle,
  CreditCard,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { PayPalCardFields } from "@/components/paypal-card-fields";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  PlanCatalog,
  CUSTOM_PLAN_CONTACT_HREF,
  customPlanCard,
  isCustomPlan,
  formatCents,
  hasStaffLogins,
  type PlanConfig,
  FREE_STAMPS,
  type PlanSlug,
  type BillingInterval,
} from "@/lib/plans";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageHeader } from "@/components/page-header";

// Why an "Upgrade with PayPal" attempt came back without a plan
// (/api/billing/paypal/wallet/return?paypal_error=…).
const PAYPAL_ERRORS: Record<string, string> = {
  declined: "PayPal couldn't take the payment. Nothing was charged. Try again, or pay by card.",
  not_approved: "The PayPal payment wasn't approved, so nothing was charged.",
  pending: "PayPal is still processing that payment. We'll be in touch once it clears; please don't pay again.",
  invalid: "We couldn't match that PayPal payment to your shop. Nothing was charged.",
  error: "Something went wrong finishing the PayPal payment. If you were charged, contact us and we'll sort it out.",
};

// sessionStorage marker set just before the redirect to Stripe Checkout or PayPal.
const PENDING_CHECKOUT_KEY = "brewstamp:checkout-pending";

// Answers to "what stopped you?" after a checkout that wasn't finished. Keep
// the keys in step with /api/billing/checkout/abandoned.
const ABANDON_REASONS = [
  { key: "just_looking", label: "Just having a look" },
  { key: "not_ready", label: "Want to try it more first" },
  { key: "price", label: "Price" },
  { key: "currency", label: "Wanted my own currency" },
  { key: "payment_method", label: "My payment method wasn't there" },
  { key: "other", label: "Something else" },
] as const;

// With the currency spelled out — a migrated subscriber may be on A$ or US$.
function moneyWithCode(cents: number, currency: string): string {
  const sym = currency === "aud" ? "A$" : currency === "usd" ? "US$" : currency.toUpperCase() + " ";
  return `${sym}${(cents / 100).toFixed(2)}`;
}

function StatusPill({ status, cancelAtPeriodEnd }: { status: string; cancelAtPeriodEnd: boolean }) {
  const cls =
    status === "active" && !cancelAtPeriodEnd ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
    : status === "active" ? "border-amber-500/30 bg-amber-500/15 text-amber-300"
    : status === "past_due" ? "border-red-500/30 bg-red-500/15 text-red-300"
    : "border-border text-muted-foreground";
  const label = status === "active" && cancelAtPeriodEnd ? "cancelling" : status === "past_due" ? "payment due" : status;
  return <Badge variant="outline" className={`text-xs font-normal ${cls}`}>{label}</Badge>;
}

interface BillingData {
  totalStamps: number;
  /** The plan catalogue, archived plans and prices included. */
  plans: PlanConfig[];
  // This shop's Free allowance: 50, or 100 if grandfathered.
  limit: number;
  freeTier: {
    tier: "free_50" | "free_100";
    label: string;
    stampLimit: number;
    grandfathered: boolean;
    changedAt: string; // ISO date the 50-stamp allowance started
  };
  ownedShops: number;
  // Set when this shop has no plan of its own but another of the owner's
  // shops pays for one, which covers this shop too.
  coveredBy: { shopId: string; shopName: string; planLabel: string } | null;
  // Provider a NEW subscription would bill through; existing subs carry
  // their own provider below.
  provider: "stripe" | "paypal";
  paypalClientId: string | null;
  paypalEnv: "sandbox" | "live";
  /** Offer "Upgrade with PayPal" (redirect to PayPal's own page). */
  paypalWallet: boolean;
  subscription: {
    provider: "stripe" | "paypal";
    status: string;
    currentPeriodEnd: string;
    planSlug: string | null;
    interval: BillingInterval | null;
    planLabel: string | null;
    cancelAtPeriodEnd: boolean;
    isSeed: boolean;
    card: { brand?: string; last4?: string; expiry?: string } | null;
    /** The PayPal account's email when the plan is paid from a PayPal account, not a card. */
    paypalAccount: string | null;
    pendingPlanSlug: string | null;
    pendingInterval: BillingInterval | null;
    failedAttempts: number;
    nextAttemptAt: string | null;
    creditCents: number;
    priceCents: number | null;
    currency: string;
  } | null;
  invoices: {
    id: string;
    date: number;
    amount: number;
    currency: string;
    status: string;
    description?: string | null;
    pdf?: string | null;
  }[];
}

const fmtDate = (d: string | number | Date, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) =>
  new Date(typeof d === "number" ? d * 1000 : d).toLocaleDateString("en-AU", opts);

export default function BillingPage() {
  const searchParams = useSearchParams();
  const [data, setData] = useState<BillingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [switchingTo, setSwitchingTo] = useState<PlanSlug | null>(null);
  const [interval, setInterval] = useState<BillingInterval>("month");
  // Plan cards show their top features; this opens every card's full list.
  const [allFeatures, setAllFeatures] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  // PayPal inline card dialogs: a first subscription, or replacing the card.
  const [checkout, setCheckout] = useState<{ plan: PlanSlug; interval: BillingInterval } | null>(null);
  const [updatingCard, setUpdatingCard] = useState(false);
  // "Keep plan" on a PayPal sub with no saved card: add the card, then resume.
  const [resumeAfterCard, setResumeAfterCard] = useState(false);
  // In-app confirmation before downgrading to Free (replaces window.confirm,
  // which owners clicked through without seeing what they'd lose).
  const [confirmCancel, setConfirmCancel] = useState(false);
  // null = the default for the shop: plans while on Free, history once paying
  // (the plan grid is then one click away under "Change plan").
  const [tabChoice, setTab] = useState<"plans" | "history" | null>(null);
  // Set when the owner comes back from Stripe Checkout without paying.
  const [abandoned, setAbandoned] = useState<{ plan: string; interval: string; provider: string } | null>(null);
  // null = not answered, "other" = typing a note, "sent" = answered.
  const [abandonReason, setAbandonReason] = useState<"other" | "sent" | null>(null);
  const [abandonNote, setAbandonNote] = useState("");

  const router = useRouter();
  function reload() {
    // The dashboard layout (plan badge, free-stamp gate on the approval
    // modal) is a server component — refresh it too so an upgrade takes
    // effect everywhere without a hard reload.
    router.refresh();
    return fetch("/api/billing")
      .then((r) => r.json())
      .then(setData);
  }

  // Back from Stripe Checkout: confirm the session so the plan shows now,
  // not whenever the webhook lands, then drop the params.
  useEffect(() => {
    if (searchParams.get("success") !== "1") return;
    try {
      sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
    } catch {}
    const sessionId = searchParams.get("session_id");
    (async () => {
      if (sessionId) {
        await fetch("/api/billing/checkout/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId }),
        }).catch(() => null);
        await reload();
      }
      toast.success("Subscription activated!");
      router.replace("/dashboard/billing", { scroll: false });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Back from Stripe Checkout without paying, by Stripe's back link
  // (?cancelled=1) or the browser's back button (which can restore this page
  // from the back/forward cache, hence the pageshow listener). Log how long
  // they were away and ask what stopped them.
  useEffect(() => {
    function check() {
      if (searchParams.get("success") === "1") return;
      // Back from PayPal with a payment that didn't go through: say why.
      const ppError = searchParams.get("paypal_error");
      if (ppError) {
        toast.error(PAYPAL_ERRORS[ppError] ?? PAYPAL_ERRORS.error);
        try {
          sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
        } catch {}
        router.replace("/dashboard/billing", { scroll: false });
        return;
      }
      let pending: { plan?: string; interval?: string; provider?: string; t?: number } | null = null;
      try {
        const raw = sessionStorage.getItem(PENDING_CHECKOUT_KEY);
        if (raw) pending = JSON.parse(raw);
        sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
      } catch {}
      const viaLink = searchParams.get("cancelled") === "1";
      if (viaLink) router.replace("/dashboard/billing", { scroll: false });
      if (!pending?.plan) return;
      const left = {
        plan: pending.plan,
        interval: pending.interval === "year" ? "year" : "month",
        provider: pending.provider === "paypal" ? "paypal" : "stripe",
      };
      setAbandoned(left);
      setAbandonReason(null);
      fetch("/api/billing/checkout/abandoned", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...left,
          seconds: pending.t ? (Date.now() - pending.t) / 1000 : null,
          via: viaLink ? "link" : "back",
        }),
      }).catch(() => null);
    }
    check();
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) check();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function sendAbandonReason(reason: string, note?: string) {
    if (!abandoned) return;
    setAbandonReason("sent");
    fetch("/api/billing/checkout/abandoned", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...abandoned, reason, note }),
    }).catch(() => null);
  }

  const hitShopLimit = searchParams.get("limit") === "1";

  useEffect(() => {
    // ?view=1 marks the page's first load, which the API logs as a visit.
    fetch("/api/billing?view=1")
      .then((res) => res.json())
      .then((d: BillingData) => {
        setData(d);
        // Default the toggle to whatever interval the user is already on.
        if (d.subscription?.interval) setInterval(d.subscription.interval);
      })
      .finally(() => setLoading(false));
  }, []);

  const currentSlug: PlanSlug = useMemo(() => {
    const sub = data?.subscription;
    if (!sub || sub.status === "canceled") return "free";
    const slug = sub.planSlug;
    return slug && slug !== "free" && data?.plans.some((p) => p.slug === slug) ? slug : "free";
  }, [data]);

  const catalog = useMemo(() => new PlanCatalog(data?.plans ?? []), [data]);
  const paying = currentSlug !== "free";
  const tab = tabChoice ?? (paying ? "history" : "plans");
  const showPlans = () => {
    setTab("plans");
    // After the tab renders.
    requestAnimationFrame(() => document.getElementById("plans")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const currentRank = catalog.rank(currentSlug);
  const currentInterval = currentSlug === "free" ? null : (data?.subscription?.interval ?? null);
  const isSeed = data?.subscription?.isSeed ?? false;
  const sub = data?.subscription ?? null;
  const isPaypalSub = currentSlug !== "free" && sub?.provider === "paypal";
  const paypalWithoutCard = isPaypalSub && !sub?.card?.last4 && !sub?.paypalAccount;

  // Deep link from the dashboard banner ("Update card"): open the card panel
  // once the subscription has loaded, then drop the param so a refresh
  // doesn't reopen it.
  const openCard = searchParams.get("card") === "1";
  useEffect(() => {
    if (!openCard || !data) return;
    if (isPaypalSub) setUpdatingCard(true);
    router.replace("/dashboard/billing", { scroll: false });
  }, [openCard, data, isPaypalSub, router]);

  function keepPlan() {
    if (paypalWithoutCard) {
      setResumeAfterCard(true);
      return setUpdatingCard(true);
    }
    handleSwitch(currentSlug);
  }
  const canCardCheckout = data?.provider === "paypal" && !!data.paypalClientId;
  const currentPlan = catalog.bySlug(currentSlug);
  // The plans on offer, plus the shop's own plan if it's one we no longer sell.
  const shownPlans = catalog.plans.filter((p) => catalog.isOnSale(p) || p.slug === currentSlug);
  const customPlan = customPlanCard(Math.max(...catalog.publicPlans.map((p) => p.shopLimit)));
  // On a private deal their own plan card replaces the "Let's talk" one, and
  // changing plan goes through us rather than a self-serve switch.
  const onCustom = isCustomPlan(currentPlan);
  const paidShown = shownPlans.filter((p) => p.slug !== "free");
  // The annual saving to advertise on the toggle (best across paid plans).
  const monthsFree = Math.max(0, ...paidShown.map((p) => catalog.monthsFree(p)));
  // A subscriber paying less than today's price for their plan keeps that price
  // (grandfathered when prices rose on 2026-10-21, or the US$5 legacy Pro).
  const lockedInCents =
    currentPlan && currentSlug !== "free" && sub?.priceCents != null && sub.priceCents < catalog.priceCents(currentPlan, currentInterval ?? "month")
      ? sub.priceCents
      : null;

  async function handleSwitch(target: PlanSlug, confirmed = false) {
    // Leaving a paid plan always goes through the confirmation dialog first.
    if (target === "free" && currentSlug !== "free" && !confirmed) {
      setConfirmCancel(true);
      return;
    }
    setConfirmCancel(false);
    setSwitchingTo(target);
    try {

      // Free → Paid on PayPal: inline card form, no redirect.
      if (currentSlug === "free" && canCardCheckout) {
        setCheckout({ plan: target, interval });
        return;
      }

      // Free → Paid uses checkout; everything else uses the switch endpoint.
      const endpoint =
        currentSlug === "free"
          ? "/api/billing/checkout"
          : "/api/billing/switch";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: target, interval }),
      });
      const result = await res.json();

      if (!res.ok) {
        toast.error(result.error || "Failed to switch plan");
        return;
      }

      if (result.url) {
        // Remember the trip to Stripe so a return without paying can be told
        // apart from an ordinary visit (see the abandoned-checkout effect).
        try {
          sessionStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ plan: target, interval, t: Date.now() }));
        } catch {}
        window.location.href = result.url;
        return;
      }

      const label = catalog.bySlug(target)?.label;
      if (target === "free") {
        toast.success("Plan will cancel at the end of your current period.");
      } else if (result.kind === "immediate") {
        toast.success(
          result.chargedCents > 0
            ? `Upgraded to ${label}. Charged ${formatCents(result.chargedCents)} today after crediting your unused time.`
            : `Upgraded to ${label} — fully covered by your remaining credit.`,
        );
      } else if (result.kind === "scheduled") {
        toast.success(`Switching to ${label} on ${fmtDate(result.effectiveAt)} — you keep your current plan until then.`);
      } else if (result.kind === "resumed") {
        toast.success("Subscription resumed.");
      } else {
        toast.success(
          `Switched to ${label}. Prorated credit applied to your next invoice.`,
        );
      }

      // Refresh local state.
      reload();
    } catch {
      toast.error("Something went wrong");
    } finally {
      setSwitchingTo(null);
    }
  }

  // "Upgrade with PayPal": the owner approves on PayPal's own page and comes
  // back through /api/billing/paypal/wallet/return, which activates the plan.
  async function handlePaypal(target: PlanSlug) {
    setSwitchingTo(`paypal:${target}`);
    try {
      const res = await fetch("/api/billing/paypal/wallet/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: target, interval }),
      });
      const result = await res.json();
      if (!res.ok || !result.url) {
        toast.error(result.error || "Could not start PayPal checkout");
        return;
      }
      try {
        sessionStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ plan: target, interval, provider: "paypal", t: Date.now() }));
      } catch {}
      window.location.href = result.url;
    } catch {
      toast.error("Something went wrong");
    } finally {
      setSwitchingTo(null);
    }
  }

  async function handlePortal() {
    setPortalLoading(true);
    try {
      const res = await fetch("/api/billing/portal", { method: "POST" });
      const { url, error } = await res.json();
      if (url) {
        window.location.href = url;
      } else {
        toast.error(error || "Failed to open billing portal");
      }
    } catch {
      toast.error("Failed to open billing portal");
    } finally {
      setPortalLoading(false);
    }
  }

  async function handleResendReceipt(invoiceId: string) {
    setResendingId(invoiceId);
    try {
      const res = await fetch("/api/billing/resend-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId }),
      });
      if (res.ok) toast.success("Receipt sent to your email");
      else toast.error("Failed to send receipt");
    } catch {
      toast.error("Failed to send receipt");
    } finally {
      setResendingId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!data || !currentPlan) return null;

  // A shop covered by the owner's plan on another shop has nothing to buy or
  // manage here: billing lives on the shop that holds the subscription.
  if (data.coveredBy && currentSlug === "free") {
    const { shopId, shopName, planLabel } = data.coveredBy;
    return (
      <div className="space-y-6">
        <PageHeader title="Billing" description="This shop is covered by your plan on another shop." />
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div>
              <div className="text-sm text-muted-foreground">Current plan</div>
              <div className="text-lg font-semibold text-foreground">
                {planLabel} · via {shopName}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Your {planLabel} plan on {shopName} covers all your shops, so this one has no stamp limit
                ({data.totalStamps.toLocaleString()} stamps so far). Manage the plan and payments from {shopName}.
              </p>
            </div>
            <Button asChild variant="outline" className="cursor-pointer">
              <a href={`/api/shop-context?switch=${shopId}`}>Go to {shopName}</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <PageHeader
          title="Billing"
          description={
            currentSlug === "free"
              ? "Pick a plan when you're ready — no card is charged until you subscribe."
              : "Your subscription, payment method and history. Change plan anytime — unused time is credited."
          }
        />
        {isPaypalSub && !sub?.card && !sub?.paypalAccount && sub?.status !== "canceled" && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 p-3 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              We couldn&apos;t save your card for renewals. Your plan is active —
              please add a card below so it renews on {sub?.currentPeriodEnd ? fmtDate(sub.currentPeriodEnd) : "your renewal date"}.
            </span>
          </div>
        )}
        {isPaypalSub && sub?.status === "past_due" && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              Your last renewal was declined
              {sub.nextAttemptAt ? ` — we'll try again on ${fmtDate(sub.nextAttemptAt)}` : ""}.
              Update your card to keep your plan running.
            </span>
          </div>
        )}
        {isPaypalSub && sub?.pendingPlanSlug && !sub.cancelAtPeriodEnd && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              Switching to {catalog.bySlug(sub.pendingPlanSlug)?.label}
              {sub.pendingInterval === "year" ? " (annual)" : " (monthly)"} on {fmtDate(sub.currentPeriodEnd)}.
              You keep your current plan until then.
            </span>
          </div>
        )}
        {abandoned && !paying && (
          <div className="mt-3 rounded-lg border bg-muted/40 p-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="font-medium">
                {abandonReason === "sent"
                  ? "Thanks, that helps."
                  : `You didn't finish upgrading to ${catalog.bySlug(abandoned.plan as PlanSlug)?.label ?? "a paid plan"}. What stopped you?`}
              </span>
              <button
                type="button"
                onClick={() => setAbandoned(null)}
                className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
              >
                Dismiss
              </button>
            </div>
            {abandonReason === null && (
              <div className="mt-2 flex flex-wrap gap-2">
                {ABANDON_REASONS.map((r) => (
                  <Button
                    key={r.key}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => (r.key === "other" ? setAbandonReason("other") : sendAbandonReason(r.key))}
                  >
                    {r.label}
                  </Button>
                ))}
              </div>
            )}
            {abandonReason === "other" && (
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendAbandonReason("other", abandonNote);
                }}
              >
                <input
                  autoFocus
                  value={abandonNote}
                  onChange={(e) => setAbandonNote(e.target.value)}
                  maxLength={300}
                  placeholder="Tell us in a few words"
                  className="h-9 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <Button type="submit" size="sm" disabled={!abandonNote.trim()}>
                  Send
                </Button>
              </form>
            )}
          </div>
        )}
        {hitShopLimit && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 p-3 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              You&apos;ve hit the shop limit on your current plan. Upgrade below
              to add another shop — your existing shops keep working.
            </span>
          </div>
        )}
        {isSeed && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              This is a seeded test subscription. Plan switching and billing
              management are disabled until the shop has a real subscription.
            </span>
          </div>
        )}
      </div>

      {/* Subscription at a glance — paying customers see their own billing
          first; Free users get a compact usage strip with the CTA. */}
      {currentSlug !== "free" && sub ? (
        <div className="grid gap-4 md:grid-cols-3">
          {/* Each card: header, details, then an action footer pinned to the
              bottom so the buttons line up across the row. */}
          <Card className="flex flex-col">
            <CardHeader className="pb-2">
              <CardDescription>Current plan</CardDescription>
              <CardTitle className="flex items-center gap-2 text-xl">
                {currentPlan.label}
                <StatusPill status={sub.status} cancelAtPeriodEnd={sub.cancelAtPeriodEnd} />
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-1.5">
              <div className="text-sm text-muted-foreground">
                <span className="text-2xl font-semibold text-foreground">
                  {sub.priceCents != null ? moneyWithCode(sub.priceCents, sub.currency) : formatCents(catalog.priceCents(currentPlan, currentInterval ?? "month"))}
                </span>{" "}
                / {currentInterval === "year" ? "year" : "month"}
              </div>
              {lockedInCents != null && (
                <div className="text-xs text-emerald-400">
                  Your original price, locked in while you stay on {currentPlan.label}.
                </div>
              )}
              {sub.currentPeriodEnd && (
                <div className="text-sm">
                  <span className="text-muted-foreground">{sub.cancelAtPeriodEnd ? "Ends on " : "Next bill "}</span>
                  <span className={sub.cancelAtPeriodEnd ? "text-amber-400" : "text-foreground"}>{fmtDate(sub.currentPeriodEnd)}</span>
                  {!sub.cancelAtPeriodEnd && sub.creditCents > 0 && (
                    <span className="text-muted-foreground"> · {formatCents(sub.creditCents)} credit applied</span>
                  )}
                </div>
              )}
              <CardActions>
                <Button size="sm" className="cursor-pointer bg-amber-700 text-white hover:bg-amber-800" onClick={showPlans} disabled={isSeed}>
                  Change plan
                </Button>
                {sub.cancelAtPeriodEnd || sub.pendingPlanSlug || sub.status === "past_due" ? (
                  <Button size="sm" variant="outline" className="cursor-pointer" disabled={isSeed || !!switchingTo} onClick={keepPlan}>
                    Keep {currentPlan.label}
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" className="ml-auto cursor-pointer text-muted-foreground hover:text-red-400" disabled={isSeed || !!switchingTo} onClick={() => handleSwitch("free")}>
                    Cancel plan
                  </Button>
                )}
              </CardActions>
            </CardContent>
          </Card>

          <Card className="flex flex-col">
            <CardHeader className="pb-2">
              <CardDescription>Payment method</CardDescription>
              <CardTitle className="flex items-center gap-2 text-xl">
                <CreditCard className="size-5 text-muted-foreground" />
                {isPaypalSub
                  ? sub.paypalAccount
                    ? "PayPal"
                    : sub.card?.last4
                      ? `${sub.card.brand ? sub.card.brand[0] + sub.card.brand.slice(1).toLowerCase() : "Card"} •••• ${sub.card.last4}`
                      : "No card saved"
                  : "Card on file"}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-1.5">
              <p className="text-sm text-muted-foreground">
                {isPaypalSub
                  ? sub.paypalAccount
                    ? `${sub.paypalAccount} · charged automatically each period.`
                    : sub.card?.expiry
                    ? `Expires ${sub.card.expiry.replace("-", "/")} · charged automatically each period.`
                    : "Charged automatically each period."
                  : "Managed securely by Stripe — update your card, view invoices or cancel in the portal."}
              </p>
              <CardActions>
                {isPaypalSub && sub.paypalAccount ? null : isPaypalSub ? (
                  <Button size="sm" variant={sub.card?.last4 ? "outline" : "default"} className={`cursor-pointer ${sub.card?.last4 ? "" : "bg-amber-700 text-white hover:bg-amber-800"}`} onClick={() => setUpdatingCard(true)}>
                    {sub.card?.last4 ? "Update card" : "Add a card"}
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" className="cursor-pointer" onClick={handlePortal} disabled={portalLoading || isSeed}>
                    {portalLoading ? <Loader2 className="mr-2 size-4 animate-spin" /> : <ExternalLink className="mr-2 size-4" />}
                    Open billing portal
                  </Button>
                )}
              </CardActions>
            </CardContent>
          </Card>

          <Card className="flex flex-col">
            <CardHeader className="pb-2">
              <CardDescription>Usage</CardDescription>
              <CardTitle className="text-xl">{data.totalStamps.toLocaleString()} stamps</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-1.5">
              <p className="text-sm text-muted-foreground">
                {currentPlan.stampLimit === "unlimited" ? "Unlimited stamps on your plan." : `${data.totalStamps} of ${currentPlan.stampLimit} stamps used.`}
              </p>
              <div className="flex items-center gap-3 text-sm">
                <span className="shrink-0">
                  <span className="text-foreground">{data.ownedShops}</span>
                  <span className="text-muted-foreground"> of {currentPlan.shopLimit} shop{currentPlan.shopLimit === 1 ? "" : "s"}</span>
                </span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-amber-600" style={{ width: `${Math.min(100, Math.round((data.ownedShops / currentPlan.shopLimit) * 100))}%` }} />
                </div>
              </div>
              <CardActions>
                <Button
                  size="sm"
                  variant="outline"
                  className="cursor-pointer"
                  onClick={showPlans}
                >
                  {data.ownedShops >= currentPlan.shopLimit && catalog.publicPlans.some((p) => p.shopLimit > currentPlan.shopLimit) ? "Need another shop? Upgrade" : "Compare plans"}
                </Button>
              </CardActions>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div>
              <div className="text-sm text-muted-foreground">Current plan</div>
              <div className="flex flex-wrap items-center gap-2 text-lg font-semibold text-foreground">
                {data.freeTier.label} · {data.totalStamps} of {data.limit} free stamps used
                {data.freeTier.grandfathered && (
                  <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-[11px] font-medium text-emerald-300">
                    {data.limit} stamps · early shop
                  </Badge>
                )}
              </div>
              <div className="mt-2 h-1.5 w-56 max-w-full overflow-hidden rounded-full bg-muted">
                <div className={`h-full rounded-full ${data.totalStamps >= data.limit ? "bg-red-500" : "bg-amber-600"}`} style={{ width: `${Math.min(100, Math.round((data.totalStamps / data.limit) * 100))}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {data.totalStamps >= data.limit
                  ? "You've used your free stamps, so new stamps are paused until you pick a plan."
                  : `${data.limit - data.totalStamps} free stamps left. Stamping pauses at ${data.limit} until you pick a plan.`}
                {data.freeTier.grandfathered &&
                  ` Your shop joined before ${fmtDate(data.freeTier.changedAt)}, so it keeps ${data.limit} free stamps (new shops get ${FREE_STAMPS}).`}
              </p>
            </div>
            <Button className="cursor-pointer bg-amber-700 text-white hover:bg-amber-800" onClick={showPlans}>
              Choose a plan
            </Button>
          </CardContent>
        </Card>
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(v as "plans" | "history")} className="space-y-6">
        <TabsList>
          {paying && (
            <TabsTrigger value="history" className="cursor-pointer">
              Billing history
              {data.invoices.length > 0 && (
                <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{data.invoices.length}</span>
              )}
            </TabsTrigger>
          )}
          <TabsTrigger value="plans" className="cursor-pointer">{paying ? "Change plan" : "Plans"}</TabsTrigger>
          {!paying && (
            <TabsTrigger value="history" className="cursor-pointer">
              Billing history
              {data.invoices.length > 0 && (
                <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{data.invoices.length}</span>
              )}
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="plans" id="plans" className="space-y-6">
      {/* Billing interval toggle */}
      <div className="flex flex-col items-center gap-2">
        <div className="inline-flex items-center rounded-full border border-border bg-muted/30 p-1 text-sm">
          <button
            type="button"
            onClick={() => setInterval("month")}
            className={`cursor-pointer rounded-full px-5 py-1.5 font-medium transition ${
              interval === "month"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setInterval("year")}
            className={`flex cursor-pointer items-center gap-2 rounded-full px-5 py-1.5 font-medium transition ${
              interval === "year"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Annual
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-500">
              {monthsFree} months free
            </span>
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          {interval === "year"
            ? `Pay for ${12 - monthsFree} months, get 12 — on every paid plan.`
            : `Switch to annual billing and get ${monthsFree} months on us.`}
        </p>
      </div>

      {/* Plan grid */}
      <div
        className={`grid gap-4 ${
          shownPlans.length + (onCustom ? 0 : 1) > 4 ? "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5" : "sm:grid-cols-2 xl:grid-cols-4"
        }`}
      >
        {shownPlans.map((plan) => {
          const isCurrentTier = plan.slug === currentSlug;
          const custom = isCustomPlan(plan);
          // For a paid tier the user only counts as "on" it when the billing
          // interval matches too — switching monthly↔annual is still a change.
          // A custom plan has the one price it was agreed at.
          const isCurrent =
            isCurrentTier &&
            (plan.slug === "free" || custom || currentInterval === interval);
          const isPaid = plan.slug !== "free";
          // A plan with no price for the toggled interval (a custom deal, or an
          // archived plan sold only one way) shows the price they pay.
          const shownInterval =
            custom || (isPaid && !catalog.priceCents(plan, interval)) ? (currentInterval ?? "month") : interval;
          const isIntervalSwitch =
            isCurrentTier && plan.slug !== "free" && !isCurrent;
          const targetRank = catalog.rank(plan.slug);
          const isUpgrade = targetRank > currentRank;
          const isDowngrade = targetRank < currentRank;
          // Spotlight the recommended tier — but never over the active plan,
          // whose emerald treatment takes precedence.
          const isPopular = !!plan.badge && !isCurrent;
          // An archived plan may have no catalogue price at all; fall back to
          // what the subscription pays.
          const subCents = isCurrentTier && sub?.priceCents != null ? sub.priceCents : 0;
          const monthCents = catalog.priceCents(plan, "month") || (currentInterval === "month" ? subCents : 0);
          const annualCents = catalog.priceCents(plan, "year") || (currentInterval === "year" ? subCents : 0);
          const features =
            plan.slug === "free"
              ? // The shop's own allowance, not the new-shop default.
                plan.features.map((f) => (/stamps total/.test(f) ? `Up to ${data.limit} stamps total` : f))
              : plan.features;

          const canResume =
            isCurrent && isPaypalSub && !!(sub?.cancelAtPeriodEnd || sub?.pendingPlanSlug);

          let ctaLabel: string;
          if (onCustom && !isCurrent) ctaLabel = "Contact us to change";
          else if (canResume) ctaLabel = "Keep this plan";
          else if (isCurrent) ctaLabel = "Current plan";
          else if (plan.slug === "free") ctaLabel = "Cancel paid plan";
          else if (isIntervalSwitch)
            ctaLabel =
              interval === "year" ? "Switch to annual" : "Switch to monthly";
          else if (isUpgrade) ctaLabel = `Upgrade to ${plan.label}`;
          else if (isDowngrade) ctaLabel = `Downgrade to ${plan.label}`;
          else ctaLabel = `Switch to ${plan.label}`;

          return (
            <Card
              key={plan.slug}
              className={`relative flex flex-col gap-4 py-5 transition-shadow ${
                isCurrent
                  ? "border-2 border-emerald-500/60"
                  : isPopular
                    ? "border-2 border-amber-600/60 shadow-lg shadow-amber-900/10"
                    : ""
              }`}
            >
              {isCurrent && (
                <div className="absolute -top-2.5 left-4 rounded-full bg-emerald-500 px-2.5 py-0.5 text-xs font-medium text-white">
                  Active
                </div>
              )}
              {isPopular && (
                <div className="absolute -top-2.5 right-4 rounded-full bg-amber-600 px-2.5 py-0.5 text-xs font-medium text-white">
                  {plan.badge}
                </div>
              )}
              <CardHeader className="gap-0.5 pb-0">
                <CardTitle className="text-base">{plan.slug === "free" ? data.freeTier.label : plan.label}</CardTitle>
                <CardDescription className="text-xs">{plan.tagline}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-4">
                {/* Price — the focal point of the card */}
                <div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-bold tracking-tight text-foreground">
                      {isPaid && shownInterval === "year" ? formatCents(annualCents) : formatCents(monthCents)}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {plan.slug === "free"
                        ? "forever"
                        : shownInterval === "year"
                          ? "/yr"
                          : "/mo"}
                    </span>
                  </div>
                  {/* Reserved line: keeps card bodies aligned across the
                      monthly/annual toggle. */}
                  <div className="mt-1.5 h-4 text-xs">
                    {custom ? (
                      <span className="text-muted-foreground">Your custom plan, agreed with Brewstamp</span>
                    ) : isPaid && shownInterval === "year" && monthCents > 0 ? (
                      <span>
                        <span className="font-semibold text-emerald-500">
                          Save {formatCents(monthCents * 12 - annualCents)}/yr
                        </span>
                        <span className="text-muted-foreground">
                          {" · "}
                          {formatCents(Math.round(annualCents / 12))}/mo
                        </span>
                      </span>
                    ) : isPaid && annualCents > 0 && shownInterval === "month" ? (
                      <span className="text-muted-foreground">
                        or {formatCents(annualCents)}/yr billed annually
                      </span>
                    ) : null}
                  </div>
                </div>

                <FeatureList features={features} all={allFeatures} />
                <Button
                  size="sm"
                  className={`w-full cursor-pointer ${
                    (isUpgrade || isPopular) && !isCurrent
                      ? "bg-amber-700 text-white hover:bg-amber-800"
                      : ""
                  }`}
                  variant={isCurrent || isDowngrade ? "outline" : "default"}
                  disabled={(isCurrent && !canResume) || isSeed || !!switchingTo}
                  onClick={() => (onCustom && !isCurrent ? router.push(CUSTOM_PLAN_CONTACT_HREF) : handleSwitch(plan.slug))}
                >
                  {switchingTo === plan.slug ? (
                    <Loader2 className="mr-2 size-4 animate-spin" />
                  ) : null}
                  {ctaLabel}
                </Button>
                {/* Free → paid only: the same plan, paid from a PayPal account
                    on PayPal's own page instead of by card through Stripe. */}
                {data.paypalWallet && currentSlug === "free" && isPaid && !custom && (
                  <button
                    type="button"
                    disabled={isSeed || !!switchingTo}
                    onClick={() => handlePaypal(plan.slug)}
                    aria-label={`Upgrade to ${plan.label} with PayPal`}
                    className="-mt-2 flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#ffc439] text-xs font-medium text-[#111827] transition-colors hover:bg-[#f2ba36] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {switchingTo === `paypal:${plan.slug}` ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <>
                        Upgrade with
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="/paypal-logo.svg" alt="PayPal" className="h-4 w-auto" />
                      </>
                    )}
                  </button>
                )}
              </CardContent>
            </Card>
          );
        })}
        {!onCustom && (
        <Card className="relative flex flex-col gap-4 border-dashed py-5">
          <CardHeader className="gap-0.5 pb-0">
            <CardTitle className="text-base">{customPlan.label}</CardTitle>
            <CardDescription className="text-xs">{customPlan.tagline}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-4">
            <div>
              <div className="flex items-baseline gap-1">
                <span className="text-3xl font-bold tracking-tight text-foreground">Let&apos;s talk</span>
              </div>
              <div className="mt-1.5 h-4 text-xs text-muted-foreground">Priced per shop for your group</div>
            </div>
            <FeatureList features={customPlan.features} all={allFeatures} />
            <Button asChild size="sm" variant="outline" className="w-full cursor-pointer">
              <a href={CUSTOM_PLAN_CONTACT_HREF}>Contact us</a>
            </Button>
          </CardContent>
        </Card>
        )}
      </div>
      <div className="-mt-2 flex justify-center">
        <button
          type="button"
          onClick={() => setAllFeatures((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          {allFeatures ? "Show fewer features" : "Show all features"}
          <ChevronDown className={`size-4 transition-transform ${allFeatures ? "rotate-180" : ""}`} />
        </button>
      </div>

      {/* Feature matrix */}
      <Card>
        <CardHeader>
          <CardTitle>Compare every plan</CardTitle>
          <CardDescription>
            What you get at each tier, side by side.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[260px]">Feature</TableHead>
                  {shownPlans.map((p) => (
                    <TableHead
                      key={p.slug}
                      className={`text-center ${
                        p.slug === currentSlug ? "text-emerald-400" : ""
                      }`}
                    >
                      {p.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                <FeatureRow
                  label="Shops"
                  hint="How many separate shop locations you can run under one account, each with its own card, QR code, and customers."
                  values={shownPlans.map((p) =>
                    p.shopLimit === 1 ? "1" : `Up to ${p.shopLimit}`,
                  )}
                />
                <FeatureRow
                  label="Stamps per month"
                  hint={`On the free trial your shop can award ${data.limit} stamps in total, ever. Paid plans award unlimited stamps with no monthly cap.`}
                  values={shownPlans.map((p) =>
                    p.stampLimit === "unlimited"
                      ? "Unlimited"
                      : `${p.slug === "free" ? data.limit : p.stampLimit} total`,
                  )}
                />
                <FeatureRow
                  label="Customer analytics"
                  hint="See who visits, how often they come back, your busiest hours, and how close customers are to a reward."
                  values={shownPlans.map((p) => p.hasAnalytics)}
                />
                <FeatureRow
                  label="Staff & manager logins"
                  hint="Give baristas and managers their own logins to approve stamps, so you don't have to share one account."
                  values={shownPlans.map((p) =>
                    p.staffLoginLimit === "unlimited" ? "Unlimited" : p.staffLoginLimit > 0 ? String(p.staffLoginLimit) : false,
                  )}
                />
                <FeatureRow
                  label="CSV customer exports"
                  hint="Download your full customer list — names, emails, stamps, and rewards redeemed — as a spreadsheet."
                  values={shownPlans.map((p) => p.hasCsvExport)}
                />
                <FeatureRow
                  label="Apple & Google Wallet passes"
                  hint="Customers add their loyalty card to Apple Wallet or Google Wallet — lock-screen presence and push updates when they earn a stamp. The browser card still works for everyone."
                  values={shownPlans.map((p) => p.hasWalletPasses)}
                />
                <FeatureRow
                  label="Cross-shop reporting"
                  hint="Roll up stamps, customers, and redemptions across all your shops into one combined view."
                  values={shownPlans.map((p) => p.hasCrossShopReporting)}
                />
                <FeatureRow
                  label="Corporate perk mode"
                  hint="Designed for companies running their own staff coffee program in partnership with a local cafe — every scan is a free reward (no stamps), limited to staff email domains and capped per person per day."
                  values={shownPlans.map((p) => p.hasPerkMode)}
                />
                <FeatureRow
                  label="Priority support"
                  hint="Your support emails jump the queue for a faster response."
                  values={shownPlans.map((p) => p.prioritySupport)}
                />
                {shownPlans.some((p) => p.dedicatedSupport) && (
                  <FeatureRow
                    label="Dedicated support"
                    hint="A named contact who knows your account, for hands-on help and onboarding."
                    values={shownPlans.map((p) => p.dedicatedSupport)}
                  />
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

        </TabsContent>

        <TabsContent value="history" className="space-y-6">
      {/* Transaction history */}
      {data.invoices.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Transaction History</CardTitle>
            <CardDescription>
              Your recent invoices and payments.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.invoices.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell>
                      {new Date(invoice.date * 1000).toLocaleDateString(
                        "en-AU",
                        { day: "numeric", month: "short", year: "numeric" },
                      )}
                    </TableCell>
                    <TableCell>
                      ${(invoice.amount / 100).toFixed(2)}
                      {invoice.description && (
                        <span className="ml-2 text-xs text-muted-foreground">{invoice.description}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          invoice.status === "paid" ? "default" : "secondary"
                        }
                        className={
                          invoice.status === "paid"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : ""
                        }
                      >
                        {invoice.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="space-x-2 text-right">
                      {invoice.pdf && (
                        <Button asChild variant="outline" size="sm" className="h-7 px-3 text-xs">
                          <a href={invoice.pdf} target="_blank" rel="noreferrer">
                            <ExternalLink className="mr-1.5 size-3" />
                            Invoice
                          </a>
                        </Button>
                      )}
                      {invoice.status === "paid" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 px-3 text-xs"
                          disabled={resendingId === invoice.id}
                          onClick={() => handleResendReceipt(invoice.id)}
                        >
                          {resendingId === invoice.id ? (
                            <Loader2 className="mr-1.5 size-3 animate-spin" />
                          ) : (
                            <Mail className="mr-1.5 size-3" />
                          )}
                          Resend Receipt
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
          {data.invoices.length === 0 && (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No payments yet. Your receipts will appear here once you subscribe.
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* PayPal: first subscription — card entered inline, in a side sheet */}
      <Sheet open={!!checkout} onOpenChange={(o) => !o && setCheckout(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-[440px]">
          {checkout && data.paypalClientId && (() => {
            const plan = catalog.bySlug(checkout.plan)!;
            const cents = catalog.priceCents(plan, checkout.interval);
            const renews = new Date();
            if (checkout.interval === "year") renews.setFullYear(renews.getFullYear() + 1);
            else renews.setMonth(renews.getMonth() + 1);
            return (
              <>
                <SheetHeader>
                  <SheetTitle>Subscribe to {plan.label}</SheetTitle>
                  <SheetDescription>{plan.tagline}. Cancel anytime from this page.</SheetDescription>
                </SheetHeader>
                <div className="space-y-6 px-4 pb-6">
                  <div className="rounded-xl border border-border bg-muted/30 p-4 text-sm">
                    <div className="flex items-baseline justify-between">
                      <span className="font-medium text-foreground">
                        {plan.label} · {checkout.interval === "year" ? "annual" : "monthly"}
                      </span>
                      <span className="text-lg font-semibold text-foreground">
                        {formatCents(cents)}
                        <span className="text-xs font-normal text-muted-foreground"> USD</span>
                      </span>
                    </div>
                    {checkout.interval === "year" && (
                      <div className="mt-1 text-xs text-emerald-500">
                        {catalog.monthsFree(plan)} months free — {formatCents(Math.round(cents / 12))}/mo equivalent
                      </div>
                    )}
                    <div className="mt-3 space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
                      <div className="flex justify-between"><span>Charged today</span><span className="text-foreground">{formatCents(cents)}</span></div>
                      <div className="flex justify-between"><span>Renews</span><span className="text-foreground">{fmtDate(renews)}</span></div>
                    </div>
                  </div>
                  <PayPalCardFields
                    mode="checkout"
                    clientId={data.paypalClientId}
                    plan={checkout.plan}
                    interval={checkout.interval}
                    submitLabel={`Pay ${formatCents(cents)} and subscribe`}
                    onSuccess={() => {
                      setCheckout(null);
                      toast.success("Subscription activated!");
                      reload();
                    }}
                  />
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* PayPal: replace the saved card (no charge) */}
      <Sheet
        open={updatingCard}
        onOpenChange={(o) => {
          setUpdatingCard(o);
          if (!o) setResumeAfterCard(false);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-[440px]">
          {data.paypalClientId && (
            <>
              <SheetHeader>
                <SheetTitle>Update card</SheetTitle>
                <SheetDescription>
                  The new card replaces {sub?.card?.last4 ? `•••• ${sub.card.last4}` : "your saved card"} and is used from the next renewal. Nothing is charged now.
                </SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-6">
                {updatingCard && (
                  <PayPalCardFields
                    mode="update"
                    clientId={data.paypalClientId}
                    currency={(sub?.currency || "usd").toUpperCase()}
                    submitLabel="Save card"
                    onSuccess={() => {
                      setUpdatingCard(false);
                      toast.success("Card saved");
                      if (resumeAfterCard && (sub?.cancelAtPeriodEnd || sub?.pendingPlanSlug)) {
                        // Opened from "Keep plan": now there's a card, resume.
                        setResumeAfterCard(false);
                        handleSwitch(currentSlug);
                      } else {
                        setResumeAfterCard(false);
                        reload();
                      }
                    }}
                  />
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Confirm leaving a paid plan: spell out what changes, default to keeping it. */}
      <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel your {currentPlan.label} plan?</DialogTitle>
            <DialogDescription>Here&apos;s what changes for this shop.</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2.5 text-sm">
            <li className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-emerald-500" />
              <span>
                {currentPlan.label} keeps working until{" "}
                <b>{sub?.currentPeriodEnd ? fmtDate(sub.currentPeriodEnd) : "the end of this billing period"}</b>, and
                you won&apos;t be charged again.
              </span>
            </li>
            <li className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
              <span>
                {data.totalStamps >= data.limit ? (
                  <>
                    After that the shop moves to the free trial. It has already used{" "}
                    <b>{data.totalStamps.toLocaleString()}</b> of its {data.limit} free stamps, so{" "}
                    <b>new stamps pause straight away</b>. Customers can&apos;t collect stamps until you pick a plan again.
                  </>
                ) : (
                  <>
                    After that the shop moves to the free trial: {data.limit - data.totalStamps} of {data.limit} free
                    stamps left, then stamping pauses.
                  </>
                )}
              </span>
            </li>
            {(hasStaffLogins(currentPlan) || currentPlan.hasCsvExport) && (
              <li className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                <span>
                  {[
                    hasStaffLogins(currentPlan) && "staff logins",
                    currentPlan.hasCsvExport && "CSV exports",
                    currentPlan.hasAnalytics && "customer analytics",
                  ]
                    .filter(Boolean)
                    .join(", ")
                    .replace(/^./, (c) => c.toUpperCase())}{" "}
                  stop working.
                </span>
              </li>
            )}
            <li className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-emerald-500" />
              <span>Your customers, cards and stamps are kept.</span>
            </li>
          </ul>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              variant="outline"
              className="cursor-pointer border-red-500/40 text-red-400 hover:bg-red-500/10 hover:text-red-400"
              disabled={!!switchingTo}
              onClick={() => handleSwitch("free", true)}
            >
              {switchingTo === "free" ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
              Cancel anyway
            </Button>
            <Button
              className="cursor-pointer bg-amber-700 text-white hover:bg-amber-800"
              onClick={() => setConfirmCancel(false)}
            >
              Keep {currentPlan.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}

function FeatureRow({
  label,
  values,
  hint,
}: {
  label: string;
  values: Array<string | boolean>;
  hint?: string;
}) {
  return (
    <TableRow>
      <TableCell className="font-medium text-foreground">
        <span className="inline-flex items-center gap-1.5">
          {label}
          {hint && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`About ${label}`}
                  className="cursor-help text-muted-foreground/60 transition-colors hover:text-foreground"
                >
                  <HelpCircle className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-[260px] text-center">
                {hint}
              </TooltipContent>
            </Tooltip>
          )}
        </span>
      </TableCell>
      {values.map((v, i) => (
        <TableCell key={i} className="text-center">
          {v === true ? (
            <Check className="mx-auto size-4 text-emerald-500" />
          ) : v === false ? (
            <Minus className="mx-auto size-4 text-stone-500" />
          ) : (
            <span className="text-sm text-muted-foreground">{v}</span>
          )}
        </TableCell>
      ))}
    </TableRow>
  );
}

// Footer row for the billing summary cards: pinned to the bottom of the card
// (mt-auto) behind a divider, so actions line up across cards of any height.
function CardActions({ children }: { children: React.ReactNode }) {
  return <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-3">{children}</div>;
}

// The top few features of a plan card, or all of them.
const TOP_FEATURES = 3;
function FeatureList({ features, all }: { features: string[]; all: boolean }) {
  return (
    <ul className="flex-1 space-y-1.5 text-[13px]">
      {(all ? features : features.slice(0, TOP_FEATURES)).map((f) => (
        <li key={f} className="flex items-start gap-2">
          <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
          <span className="text-muted-foreground">{f}</span>
        </li>
      ))}
      {!all && features.length > TOP_FEATURES && (
        <li className="pl-5.5 text-xs text-muted-foreground/70">+{features.length - TOP_FEATURES} more</li>
      )}
    </ul>
  );
}
