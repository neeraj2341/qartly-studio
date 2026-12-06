// Provider-agnostic pricing catalog: credit packs + plans, fixed clean price points per
// currency, credit math and real-world examples. Client-safe.
import { estimateBeats, estimateStitch } from "../pricing";
import type { Beat, Project } from "../types";

export const CURRENCIES = ["INR", "JPY", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CURRENCY_INFO: Record<Currency, { symbol: string; locale: string; label: string; decimals: number }> = {
  INR: { symbol: "₹", locale: "en-IN", label: "₹ INR", decimals: 0 },
  JPY: { symbol: "¥", locale: "ja-JP", label: "¥ JPY", decimals: 0 },
  USD: { symbol: "$", locale: "en-US", label: "$ USD", decimals: 2 },
};

export function isCurrency(v: unknown): v is Currency {
  return typeof v === "string" && (CURRENCIES as readonly string[]).includes(v);
}

/** Country → currency: IN → INR, JP → JPY, everything else → USD. */
export function currencyForCountry(country: string | null | undefined): Currency {
  const c = (country ?? "").toUpperCase();
  if (c === "IN") return "INR";
  if (c === "JP") return "JPY";
  return "USD";
}

/** Locale-aware money formatting (₹1,499 · ¥2,980 · $19). Whole prices drop decimals. */
export function formatMoney(amount: number, currency: Currency, opts: { exact?: boolean } = {}): string {
  const info = CURRENCY_INFO[currency];
  const whole = Number.isInteger(amount) && !opts.exact;
  return new Intl.NumberFormat(info.locale, {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : info.decimals,
    maximumFractionDigits: whole ? 0 : info.decimals,
  }).format(amount);
}

/**
 * 1 credit covers US$0.004 of estimated cloud compute (GPU + CPU). Every paid action is
 * priced in whole credits, minimum 1. Constant (not env) so the browser and server agree.
 */
export const USD_PER_CREDIT = 0.004;

export function creditsForUsd(usd: number): number {
  if (!(usd > 0)) return 0;
  return Math.max(1, Math.ceil(usd / USD_PER_CREDIT - 1e-9));
}

/** Credits for an estimate, exactly as the server debits them (per scene, then the export). */
export function estimateCredits(est: { lines: { usd: number }[]; stitch?: { usd: number } | null }): { scenes: number; export: number; total: number } {
  const scenes = est.lines.reduce((s, l) => s + creditsForUsd(l.usd), 0);
  const exp = est.stitch ? creditsForUsd(est.stitch.usd) : 0;
  return { scenes, export: exp, total: scenes + exp };
}

export type ItemKind = "pack" | "subscription";

export interface CatalogItem {
  id: string;
  kind: ItemKind;
  name: string;
  credits: number; // per purchase, or per billing period for subscriptions
  blurb: string;
  prices: Record<Currency, number>;
  highlight?: boolean;
}

export const CATALOG: CatalogItem[] = [
  {
    id: "pack_starter",
    kind: "pack",
    name: "Starter pack",
    credits: 250,
    blurb: "Try it on a few Shorts",
    prices: { INR: 249, JPY: 480, USD: 3 },
  },
  {
    id: "pack_creator",
    kind: "pack",
    name: "Creator pack",
    credits: 800,
    blurb: "Best value for occasional videos",
    prices: { INR: 699, JPY: 1480, USD: 9 },
    highlight: true,
  },
  {
    id: "plan_pro",
    kind: "subscription",
    name: "Pro monthly",
    credits: 2500,
    blurb: "Fresh credits every month, cancel anytime",
    prices: { INR: 1499, JPY: 2980, USD: 19 },
  },
];

export function getItem(id: string): CatalogItem | undefined {
  return CATALOG.find((i) => i.id === id);
}

// ---------------------------------------------------------------------------
// Real-world examples, priced with the same estimator the Studio uses.
// ---------------------------------------------------------------------------

const EXAMPLE_PROJECT = {
  aspect_ratio: "9:16",
  resolution: "1080p",
  fps: 30,
  burn_captions: true,
} as Project;

function synthBeats(count: number, seconds: number, motion: number, photos: number): Beat[] {
  return Array.from({ length: count }, (_, i) => {
    const isMotion = i < motion;
    const isPhoto = !isMotion && i < motion + photos;
    return {
      id: `ex-${i}`,
      index: i,
      duration_sec: seconds,
      render_mode: isMotion ? "ai_motion" : "still_ken_burns",
      model_id: isMotion ? "ltx_video" : "flux_schnell",
      gpu_tier: "L4",
      source_image_url: isPhoto ? "x" : null,
      asset_path: null,
      status: "draft",
    } as unknown as Beat;
  });
}

export interface PriceExample {
  title: string;
  detail: string;
  credits: number;
}

export function priceExamples(): PriceExample[] {
  const cases: { title: string; detail: string; beats: Beat[]; project: Project }[] = [
    {
      title: "30-second product Short",
      detail: "8 scenes · your photos + 2 AI motion clips",
      beats: synthBeats(8, 4, 2, 6),
      project: EXAMPLE_PROJECT,
    },
    {
      title: "60-second Reel, all AI",
      detail: "15 scenes · 30% AI motion",
      beats: synthBeats(15, 4, 5, 0),
      project: EXAMPLE_PROJECT,
    },
    {
      title: "3-minute explainer",
      detail: "25 scenes · 16:9 · 20% AI motion",
      beats: synthBeats(25, 7, 5, 0),
      project: { ...EXAMPLE_PROJECT, aspect_ratio: "16:9" } as Project,
    },
  ];
  return cases.map((c) => {
    const est = estimateBeats(c.beats, c.project);
    return { title: c.title, detail: c.detail, credits: estimateCredits({ lines: est.lines, stitch: estimateStitch(c.beats, c.project) }).total };
  });
}

/** Live estimator for the pricing page: length, share of AI motion and of your own photos. */
export function quickEstimate(o: { seconds: number; motionShare: number; photoShare: number; vertical: boolean }): number {
  const count = Math.max(1, Math.round(o.seconds / (o.vertical ? 4 : 6)));
  const motion = Math.min(count, Math.round(count * o.motionShare));
  const photos = Math.min(count - motion, Math.round(count * o.photoShare));
  const beats = synthBeats(count, o.seconds / count, motion, photos);
  const project = (o.vertical ? EXAMPLE_PROJECT : { ...EXAMPLE_PROJECT, aspect_ratio: "16:9" }) as Project;
  return estimateCredits({ lines: estimateBeats(beats, project).lines, stitch: estimateStitch(beats, project) }).total;
}

/** What `credits` cost at the best pack rate in this currency. */
export function creditsToMoney(credits: number, currency: Currency): number {
  const rate = Math.min(...CATALOG.filter((i) => i.kind === "pack").map((i) => i.prices[currency] / i.credits));
  return credits * rate;
}

export const BILLING_FAQ: { q: string; a: string }[] = [
  {
    q: "What is a credit?",
    a: "Credits pay for the cloud computers that draw and animate your scenes. You always see the cost in credits before anything is generated.",
  },
  {
    q: "What's free?",
    a: "Writing scripts, creating scenes, uploading photos and previewing are free. Scenes that use your own photo cost almost nothing, because only the final export uses compute.",
  },
  {
    q: "What if a scene fails?",
    a: "Credits for a scene or export that fails are returned to your balance automatically.",
  },
  {
    q: "Do credits expire?",
    a: "Pack credits don't expire. Pro credits are added each month while your plan is active.",
  },
  {
    q: "Which currency am I charged in?",
    a: "We pick ₹, ¥ or $ from your location. You can switch it, and the checkout charges exactly the price shown.",
  },
  {
    q: "How do I cancel or get invoices?",
    a: "Open Account → Manage billing to cancel, update your card or download invoices.",
  },
];

// ---------------------------------------------------------------------------
// Shapes returned by /api/account (client-safe)
// ---------------------------------------------------------------------------

export interface AccountSummary {
  signed_in: boolean;
  email: string | null;
  display_name: string | null;
  founder: boolean;
  paywall: boolean;
  balance: number | null;
  plan: { id: string; name: string; status: string; renews_at: string | null };
  has_billing_customer: boolean;
  billing_configured: boolean;
  /** "test" whenever the provider isn't explicitly in live mode → UI shows a Test Mode badge. */
  billing_mode: "test" | "live";
  /** Catalog items purchasable in the resolved currency. */
  available_items: string[];
  currency: Currency;
  currency_source: "account" | "cookie" | "detected" | "default";
  country: string | null;
  preferences: {
    language: string;
    currency: Currency | null;
    default_format: string | null;
    default_aspect: string | null;
  };
  dev_sign_in: boolean;
}

export interface ActivityItem {
  id: string;
  at: string;
  kind: "credit" | "job";
  title: string;
  detail: string;
  credits: number | null;
  project_id: string | null;
  status?: string;
}
