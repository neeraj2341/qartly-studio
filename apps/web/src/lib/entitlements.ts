import "server-only";
import { getSession, type Session } from "./auth";
import { getAccountStore, InsufficientCreditsError, type Account } from "./billing/store";
import { getRepo } from "./db";
import { HttpError } from "./http";
import type { Beat, Project, RenderJob } from "./types";

/**
 * Entitlements: who may spend GPU/CPU, and the credit wallet that pays for it.
 *
 *  PAYWALL_ENABLED=true   → generation/export routes need a signed-in account with credits.
 *  (unset / false)        → original single-user behaviour; nothing is charged.
 *  FOUNDER_EMAILS=a@x,b@y → these accounts (and accounts.is_founder) never pay — for your
 *                            own testing. Evaluated on every request (removing an email
 *                            revokes it); is_founder is only ever set by hand in SQL.
 *                            Modal spend caps still apply to everyone.
 */

export function paywallEnabled(): boolean {
  return /^(1|true|yes|on)$/i.test(process.env.PAYWALL_ENABLED ?? "");
}

function founderEmails(): string[] {
  return (process.env.FOUNDER_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isFounder(account: Pick<Account, "email" | "is_founder"> | null | undefined): boolean {
  if (!account) return false;
  return account.is_founder || founderEmails().includes(account.email.toLowerCase());
}

const signupBonus = () => Math.max(0, Math.floor(Number(process.env.SIGNUP_BONUS_CREDITS ?? 50) || 0));

/** Creates the account on first sign-in (signup bonus). Idempotent. */
export async function ensureAccount(id: string, email: string): Promise<Account> {
  const store = getAccountStore();
  const { account, created } = await store.upsertAccount(id, email);
  if (created && signupBonus() > 0) {
    await store.grant(id, signupBonus(), "signup_bonus", `signup:${id}`, { note: "Welcome credits" });
  }
  return account;
}

export interface Viewer {
  session: Session | null;
  account: Account | null;
  founder: boolean;
}

export async function getViewer(): Promise<Viewer> {
  const session = await getSession();
  if (!session) return { session: null, account: null, founder: false };
  try {
    const store = getAccountStore();
    const account = (await store.getAccount(session.sub)) ?? (await ensureAccount(session.sub, session.email));
    return { session, account, founder: isFounder(account) };
  } catch (err) {
    // With the paywall on, accounts are required: surface the failure.
    if (paywallEnabled()) throw err;
    // Paywall off: an accounts-store problem (e.g. migration 003 not applied yet) must never
    // break the original single-user flows — continue as an anonymous viewer.
    console.warn("[qartly] account lookup failed (paywall off, continuing):", (err as Error).message);
    return { session, account: null, founder: false };
  }
}

export async function requireViewer(): Promise<Viewer & { session: Session; account: Account }> {
  const v = await getViewer();
  if (!v.session || !v.account) throw new HttpError(401, "Sign in to continue.", { code: "sign_in_required" });
  return v as Viewer & { session: Session; account: Account };
}

// ---------------------------------------------------------------------------
// Charging
// ---------------------------------------------------------------------------

export interface ChargeContext {
  accountId: string | null;
  /** Credits are checked and debited. */
  enforce: boolean;
  /** Founder / test account: tracked, never charged. */
  bypass: boolean;
}

export const NO_CHARGE: ChargeContext = { accountId: null, enforce: false, bypass: true };

/** For user-initiated paid routes (dispatch, re-roll, export). */
export async function chargeContext(): Promise<ChargeContext> {
  const v = await getViewer();
  if (!paywallEnabled()) return { accountId: v.account?.id ?? null, enforce: false, bypass: true };
  if (!v.account) throw new HttpError(401, "Sign in to generate videos.", { code: "sign_in_required" });
  return { accountId: v.account.id, enforce: !v.founder, bypass: v.founder };
}

/** For server-initiated work (e.g. the auto re-stitch after a re-roll) billed to the job's account. */
export async function chargeContextForAccount(accountId: string | null | undefined): Promise<ChargeContext> {
  if (!paywallEnabled() || !accountId) return { accountId: accountId ?? null, enforce: false, bypass: true };
  const account = await getAccountStore().getAccount(accountId);
  const founder = isFounder(account);
  return { accountId, enforce: !founder, bypass: founder };
}

export async function creditBalance(accountId: string): Promise<number> {
  return getAccountStore().balance(accountId);
}

/** Throws 402 {code:"credits_required"} when the wallet can't cover `credits`. */
export async function assertCredits(ctx: ChargeContext, credits: number): Promise<void> {
  if (!ctx.enforce || credits <= 0 || !ctx.accountId) return;
  const balance = await creditBalance(ctx.accountId);
  if (balance < credits) {
    throw new HttpError(402, `This needs ${credits} credits — you have ${balance}.`, { code: "credits_required", needed: credits, balance });
  }
}

/** Debits credits for one job (idempotent per job). Returns the credits actually charged. */
export async function debitJob(ctx: ChargeContext, job: { id: string; project_id: string }, credits: number, note: string): Promise<number> {
  if (!ctx.enforce || credits <= 0 || !ctx.accountId) return 0;
  try {
    await getAccountStore().debit(ctx.accountId, credits, `job:${job.id}`, { projectId: job.project_id, jobId: job.id, note });
    return credits;
  } catch (err) {
    if (err instanceof InsufficientCreditsError) {
      throw new HttpError(402, `This needs ${credits} credits — you have ${err.balance}.`, { code: "credits_required", needed: credits, balance: err.balance });
    }
    throw err;
  }
}

/** Returns a failed job's credits (idempotent). */
export async function refundJob(job: Pick<RenderJob, "id" | "project_id" | "account_id" | "credits">, why: string): Promise<void> {
  if (!job.account_id || !job.credits || job.credits <= 0) return;
  try {
    await getAccountStore().grant(job.account_id, job.credits, "refund", `refund:${job.id}`, { projectId: job.project_id, jobId: job.id, note: why });
  } catch (err) {
    console.error("[qartly] credit refund failed:", (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Ownership (only enforced with the paywall on; single-user mode stays open)
// ---------------------------------------------------------------------------

async function canAccess(project: Project): Promise<boolean> {
  if (!paywallEnabled()) return true;
  const v = await getViewer();
  if (!v.account) throw new HttpError(401, "Sign in to open this project.", { code: "sign_in_required" });
  if (v.founder) return true;
  return project.account_id === v.account.id;
}

export async function requireProjectAccess(id: string): Promise<Project> {
  const p = await getRepo().getProject(id);
  if (!p || !(await canAccess(p))) throw new HttpError(404, "Project not found");
  return p;
}

export async function requireBeatAccess(id: string): Promise<{ beat: Beat; project: Project }> {
  const beat = await getRepo().getBeat(id);
  if (!beat) throw new HttpError(404, "Beat not found");
  const project = await requireProjectAccess(beat.project_id);
  return { beat, project };
}

/** Which account's projects the dashboard lists (undefined = all). */
export async function projectScope(): Promise<string | undefined> {
  if (!paywallEnabled()) return undefined;
  const v = await getViewer();
  if (v.founder) return undefined;
  return v.account?.id ?? "00000000-0000-0000-0000-000000000000";
}

/** Route-facing aliases: same as services.requireProject/requireBeat plus the ownership check. */
export const requireOwnedProject = requireProjectAccess;
export async function requireOwnedBeat(id: string): Promise<Beat> {
  return (await requireBeatAccess(id)).beat;
}

export interface CreditQuote {
  needed: number;
  balance: number | null;
  enforced: boolean;
  founder: boolean;
}

/** What the confirm dialogs show: credits this action needs vs. the wallet. */
export async function creditQuote(ctx: ChargeContext, needed: number): Promise<CreditQuote> {
  const balance = ctx.accountId ? await creditBalance(ctx.accountId).catch(() => null) : null;
  return { needed, balance, enforced: ctx.enforce, founder: ctx.bypass && paywallEnabled() };
}

/** Like chargeContext() but never throws — for dry-run quotes shown before sign-in. */
export async function quoteContext(): Promise<ChargeContext> {
  try {
    return await chargeContext();
  } catch {
    return { accountId: null, enforce: true, bypass: false };
  }
}
