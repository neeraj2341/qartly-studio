import "server-only";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured } from "../db";
import type { AspectRatio, VideoFormat } from "../types";
import type { Currency } from "./catalog";

export type PlanStatus = "none" | "active" | "on_hold" | "cancelled" | "expired" | "failed";
export type CreditReason = "signup_bonus" | "purchase" | "subscription_grant" | "dispatch" | "refund" | "adjust";

export interface Account {
  id: string;
  email: string;
  display_name: string | null;
  is_founder: boolean;
  preferred_currency: Currency | null;
  preferred_language: string;
  default_format: VideoFormat | null;
  default_aspect: AspectRatio | null;
  billing_provider: string | null;
  billing_customer_id: string | null;
  plan_id: string;
  plan_status: PlanStatus;
  plan_renews_at: string | null;
  subscription_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreditTxn {
  id: string;
  account_id: string;
  delta: number;
  reason: CreditReason;
  project_id: string | null;
  job_id: string | null;
  idempotency_key: string | null;
  note: string | null;
  created_at: string;
}

export type AccountPatch = Partial<Omit<Account, "id" | "email" | "created_at" | "updated_at">>;

export class InsufficientCreditsError extends Error {
  constructor(public balance: number) {
    super("insufficient_credits");
  }
}

export interface AccountStore {
  getAccount(id: string): Promise<Account | null>;
  findByCustomer(provider: string, customerId: string): Promise<Account | null>;
  findByEmail(email: string): Promise<Account | null>;
  upsertAccount(id: string, email: string): Promise<{ account: Account; created: boolean }>;
  updateAccount(id: string, patch: AccountPatch): Promise<Account>;
  balance(accountId: string): Promise<number>;
  transactions(accountId: string, limit?: number): Promise<CreditTxn[]>;
  /** The wallet entry written with this idempotency key (e.g. the purchase a refund reverses). */
  findTxnByKey(key: string): Promise<CreditTxn | null>;
  /** Atomic + idempotent. Throws InsufficientCreditsError. Returns the new balance. */
  debit(accountId: string, amount: number, key: string, ref?: { projectId?: string | null; jobId?: string | null; note?: string }): Promise<number>;
  /** Idempotent by key. Returns true when credits were added now. */
  grant(accountId: string, amount: number, reason: CreditReason, key: string, ref?: { projectId?: string | null; jobId?: string | null; note?: string }): Promise<boolean>;
  /** Records a provider event; returns false if it was already processed (duplicate delivery). */
  beginEvent(provider: string, eventId: string, type: string, payload: unknown): Promise<boolean>;
  finishEvent(provider: string, eventId: string, result: { accountId?: string | null; error?: string | null }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------

class SupabaseAccountStore implements AccountStore {
  private db: SupabaseClient;
  constructor() {
    this.db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  private one<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
    if (res.error) throw new Error(`Supabase ${what}: ${res.error.message}`);
    if (res.data === null) throw new Error(`Supabase ${what}: not found`);
    return res.data;
  }

  async getAccount(id: string) {
    const { data, error } = await this.db.from("accounts").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Supabase get account: ${error.message}`);
    return (data as Account | null) ?? null;
  }

  async findByCustomer(provider: string, customerId: string) {
    const { data, error } = await this.db.from("accounts").select("*").eq("billing_provider", provider).eq("billing_customer_id", customerId).maybeSingle();
    if (error) throw new Error(`Supabase find account: ${error.message}`);
    return (data as Account | null) ?? null;
  }

  async findByEmail(email: string) {
    const { data, error } = await this.db.from("accounts").select("*").ilike("email", email).maybeSingle();
    if (error) throw new Error(`Supabase find account: ${error.message}`);
    return (data as Account | null) ?? null;
  }

  async upsertAccount(id: string, email: string) {
    const existing = await this.getAccount(id);
    if (existing) return { account: existing, created: false };
    const account = this.one(await this.db.from("accounts").insert({ id, email }).select("*").single(), "create account") as Account;
    return { account, created: true };
  }

  async updateAccount(id: string, patch: AccountPatch) {
    return this.one(await this.db.from("accounts").update(patch).eq("id", id).select("*").single(), "update account") as Account;
  }

  async balance(accountId: string) {
    const { data, error } = await this.db.from("account_balances").select("balance").eq("account_id", accountId).maybeSingle();
    if (error) throw new Error(`Supabase balance: ${error.message}`);
    return Number((data as { balance: number } | null)?.balance ?? 0);
  }

  async transactions(accountId: string, limit = 50) {
    const rows = this.one(
      await this.db.from("account_credit_transactions").select("*").eq("account_id", accountId).order("created_at", { ascending: false }).limit(limit),
      "transactions",
    );
    return rows as CreditTxn[];
  }

  async findTxnByKey(key: string) {
    const { data, error } = await this.db.from("account_credit_transactions").select("*").eq("idempotency_key", key).maybeSingle();
    if (error) throw new Error(`Supabase find txn: ${error.message}`);
    return (data as CreditTxn | null) ?? null;
  }

  async debit(accountId: string, amount: number, key: string, ref: { projectId?: string | null; jobId?: string | null; note?: string } = {}) {
    const { data, error } = await this.db.rpc("qartly_debit_credits", {
      p_account: accountId,
      p_amount: amount,
      p_key: key,
      p_project: ref.projectId ?? null,
      p_job: ref.jobId ?? null,
      p_note: ref.note ?? null,
    });
    if (error) {
      if (error.message.includes("insufficient_credits")) {
        const details = (error as { details?: string }).details;
        throw new InsufficientCreditsError(Number(details) || (await this.balance(accountId)));
      }
      throw new Error(`Supabase debit: ${error.message}`);
    }
    return Number(data);
  }

  async grant(accountId: string, amount: number, reason: CreditReason, key: string, ref: { projectId?: string | null; jobId?: string | null; note?: string } = {}) {
    const { data, error } = await this.db.rpc("qartly_grant_credits", {
      p_account: accountId,
      p_amount: amount,
      p_reason: reason,
      p_key: key,
      p_project: ref.projectId ?? null,
      p_job: ref.jobId ?? null,
      p_note: ref.note ?? null,
    });
    if (error) throw new Error(`Supabase grant: ${error.message}`);
    return Boolean(data);
  }

  async beginEvent(provider: string, eventId: string, type: string, payload: unknown) {
    const ins = await this.db.from("billing_events").insert({ provider, event_id: eventId, type, payload });
    if (!ins.error) return true;
    if (ins.error.code !== "23505") throw new Error(`Supabase billing event: ${ins.error.message}`);
    // Duplicate delivery: only reprocess if the previous attempt didn't finish.
    const { data } = await this.db.from("billing_events").select("processed_at").eq("provider", provider).eq("event_id", eventId).maybeSingle();
    return !(data as { processed_at: string | null } | null)?.processed_at;
  }

  async finishEvent(provider: string, eventId: string, result: { accountId?: string | null; error?: string | null }) {
    await this.db
      .from("billing_events")
      .update({ account_id: result.accountId ?? null, error: result.error ?? null, processed_at: result.error ? null : new Date().toISOString() })
      .eq("provider", provider)
      .eq("event_id", eventId);
  }
}

// ---------------------------------------------------------------------------
// In-memory (local UI development only)
// ---------------------------------------------------------------------------

interface MemBilling {
  accounts: Map<string, Account>;
  txns: CreditTxn[];
  events: Map<string, { processed: boolean }>;
}
const g = globalThis as unknown as { __qartlyBilling?: MemBilling };
const mem: MemBilling = (g.__qartlyBilling ??= { accounts: new Map(), txns: [], events: new Map() });
const now = () => new Date().toISOString();

class MemoryAccountStore implements AccountStore {
  async getAccount(id: string) {
    return mem.accounts.get(id) ?? null;
  }
  async findByCustomer(provider: string, customerId: string) {
    return [...mem.accounts.values()].find((a) => a.billing_provider === provider && a.billing_customer_id === customerId) ?? null;
  }
  async findByEmail(email: string) {
    return [...mem.accounts.values()].find((a) => a.email.toLowerCase() === email.toLowerCase()) ?? null;
  }
  async upsertAccount(id: string, email: string) {
    const existing = mem.accounts.get(id);
    if (existing) return { account: existing, created: false };
    const account: Account = {
      id, email, display_name: null, is_founder: false, preferred_currency: null, preferred_language: "en",
      default_format: null, default_aspect: null, billing_provider: null, billing_customer_id: null,
      plan_id: "free", plan_status: "none", plan_renews_at: null, subscription_id: null, created_at: now(), updated_at: now(),
    };
    mem.accounts.set(id, account);
    return { account, created: true };
  }
  async updateAccount(id: string, patch: AccountPatch) {
    const a = mem.accounts.get(id);
    if (!a) throw new Error("account not found");
    const next = { ...a, ...patch, updated_at: now() };
    mem.accounts.set(id, next);
    return next;
  }
  async balance(accountId: string) {
    return mem.txns.filter((t) => t.account_id === accountId).reduce((s, t) => s + t.delta, 0);
  }
  async transactions(accountId: string, limit = 50) {
    return mem.txns.filter((t) => t.account_id === accountId).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
  }
  async findTxnByKey(key: string) {
    return mem.txns.find((t) => t.idempotency_key === key) ?? null;
  }
  private push(accountId: string, delta: number, reason: CreditReason, key: string, ref: { projectId?: string | null; jobId?: string | null; note?: string }) {
    mem.txns.push({ id: randomUUID(), account_id: accountId, delta, reason, project_id: ref.projectId ?? null, job_id: ref.jobId ?? null, idempotency_key: key, note: ref.note ?? null, created_at: now() });
  }
  async debit(accountId: string, amount: number, key: string, ref: { projectId?: string | null; jobId?: string | null; note?: string } = {}) {
    if (mem.txns.some((t) => t.idempotency_key === key)) return this.balance(accountId);
    const bal = await this.balance(accountId);
    if (bal < amount) throw new InsufficientCreditsError(bal);
    this.push(accountId, -amount, "dispatch", key, ref);
    return bal - amount;
  }
  async grant(accountId: string, amount: number, reason: CreditReason, key: string, ref: { projectId?: string | null; jobId?: string | null; note?: string } = {}) {
    if (mem.txns.some((t) => t.idempotency_key === key)) return false;
    this.push(accountId, amount, reason, key, ref);
    return true;
  }
  async beginEvent(provider: string, eventId: string) {
    const k = `${provider}:${eventId}`;
    const e = mem.events.get(k);
    if (e?.processed) return false;
    mem.events.set(k, { processed: false });
    return true;
  }
  async finishEvent(provider: string, eventId: string, result: { error?: string | null }) {
    mem.events.set(`${provider}:${eventId}`, { processed: !result.error });
  }
}

let store: AccountStore | null = null;
export function getAccountStore(): AccountStore {
  return (store ??= isSupabaseConfigured() ? new SupabaseAccountStore() : new MemoryAccountStore());
}
