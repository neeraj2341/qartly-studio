-- 003: accounts + credit wallet (provider-agnostic billing), webhook idempotency,
-- per-project/beat language, and the project asset tray (model / product photos).
--
-- Access model is unchanged: RLS on, no anon/authenticated policies. The Next.js server
-- uses the service-role key and enforces account ownership in code.

-- ---------------------------------------------------------------------------
-- Accounts (id = Supabase Auth user id)
-- ---------------------------------------------------------------------------
create table if not exists public.accounts (
  id                  uuid primary key,
  email               text not null unique,
  display_name        text,
  is_founder          boolean not null default false,
  preferred_currency  text check (preferred_currency in ('INR', 'JPY', 'USD')),
  preferred_language  text not null default 'en',
  default_format      video_format,
  default_aspect      aspect_ratio,
  billing_provider    text,
  billing_customer_id text,
  plan_id             text not null default 'free',
  plan_status         text not null default 'none'
                      check (plan_status in ('none', 'active', 'on_hold', 'cancelled', 'expired', 'failed')),
  plan_renews_at      timestamptz,
  subscription_id     text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists accounts_customer_idx on public.accounts (billing_provider, billing_customer_id);

drop trigger if exists accounts_touch on public.accounts;
create trigger accounts_touch before update on public.accounts
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Credit wallet: append-only transactions; balance = sum(delta).
-- (Separate from credit_ledger, which tracks the operator's Modal USD spend.)
-- ---------------------------------------------------------------------------
create table if not exists public.account_credit_transactions (
  id               uuid primary key default gen_random_uuid(),
  account_id       uuid not null references public.accounts(id) on delete cascade,
  delta            integer not null,
  reason           text not null check (reason in ('signup_bonus', 'purchase', 'subscription_grant', 'dispatch', 'refund', 'adjust')),
  project_id       uuid references public.projects(id) on delete set null,
  job_id           uuid references public.render_jobs(id) on delete set null,
  idempotency_key  text unique,
  note             text,
  created_at       timestamptz not null default now()
);

create index if not exists act_account_idx on public.account_credit_transactions (account_id, created_at desc);

create or replace view public.account_balances as
  select account_id, coalesce(sum(delta), 0)::integer as balance
    from public.account_credit_transactions
   group by account_id;

-- Atomic, idempotent debit. Locks the account row so parallel dispatches cannot overspend.
-- Returns the new balance; raises 'insufficient_credits' (SQLSTATE P0001) when short.
create or replace function public.qartly_debit_credits(
  p_account uuid, p_amount integer, p_key text, p_project uuid default null, p_job uuid default null, p_note text default null
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_balance integer;
begin
  if p_amount <= 0 then
    raise exception 'amount must be positive';
  end if;
  perform 1 from public.accounts where id = p_account for update;
  if not found then
    raise exception 'unknown_account';
  end if;
  if p_key is not null and exists (select 1 from public.account_credit_transactions where idempotency_key = p_key) then
    select coalesce(sum(delta), 0) into v_balance from public.account_credit_transactions where account_id = p_account;
    return v_balance;
  end if;
  select coalesce(sum(delta), 0) into v_balance from public.account_credit_transactions where account_id = p_account;
  if v_balance < p_amount then
    raise exception 'insufficient_credits' using detail = v_balance::text;
  end if;
  insert into public.account_credit_transactions (account_id, delta, reason, project_id, job_id, idempotency_key, note)
  values (p_account, -p_amount, 'dispatch', p_project, p_job, p_key, p_note);
  return v_balance - p_amount;
end $$;

-- Idempotent grant (purchases, subscription renewals, refunds, signup bonus).
create or replace function public.qartly_grant_credits(
  p_account uuid, p_amount integer, p_reason text, p_key text, p_project uuid default null, p_job uuid default null, p_note text default null
) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into public.account_credit_transactions (account_id, delta, reason, project_id, job_id, idempotency_key, note)
  values (p_account, p_amount, p_reason, p_project, p_job, p_key, p_note)
  on conflict (idempotency_key) do nothing;
  return found;
end $$;

revoke all on function public.qartly_debit_credits(uuid, integer, text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.qartly_grant_credits(uuid, integer, text, text, uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Billing webhook events (idempotency + audit), keyed by provider event id.
-- ---------------------------------------------------------------------------
create table if not exists public.billing_events (
  provider      text not null,
  event_id      text not null,
  type          text not null,
  account_id    uuid references public.accounts(id) on delete set null,
  payload       jsonb not null,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  error         text,
  primary key (provider, event_id)
);

-- ---------------------------------------------------------------------------
-- Ownership, language, credits on jobs
-- ---------------------------------------------------------------------------
alter table public.projects    add column if not exists account_id uuid references public.accounts(id) on delete set null;
alter table public.projects    add column if not exists language text not null default 'en';
alter table public.beats       add column if not exists language text;
alter table public.beats       add column if not exists asset_ids uuid[] not null default '{}';
alter table public.render_jobs add column if not exists account_id uuid references public.accounts(id) on delete set null;
alter table public.render_jobs add column if not exists credits integer not null default 0;

create index if not exists projects_account_idx on public.projects (account_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Project asset tray (public qartly-uploads bucket)
-- ---------------------------------------------------------------------------
create table if not exists public.project_assets (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects(id) on delete cascade,
  kind        text not null check (kind in ('model', 'product', 'other')),
  label       text,
  path        text not null,
  url         text not null,
  width       integer,
  height      integer,
  created_at  timestamptz not null default now()
);

create index if not exists project_assets_project_idx on public.project_assets (project_id, created_at);

alter table public.accounts                    enable row level security;
alter table public.account_credit_transactions enable row level security;
alter table public.billing_events              enable row level security;
alter table public.project_assets              enable row level security;
revoke all on public.account_balances from anon, authenticated;
