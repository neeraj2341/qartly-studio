import type { Metadata } from "next";
import { PricingView } from "@/components/account/PricingView";
import { accountSummary } from "@/lib/account-summary";
import { BILLING_FAQ, priceExamples } from "@/lib/billing/catalog";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pricing · Qartly Studio" };

export default async function PricingPage() {
  const summary = await accountSummary();
  return <PricingView initial={summary} examples={priceExamples()} faq={BILLING_FAQ} />;
}
