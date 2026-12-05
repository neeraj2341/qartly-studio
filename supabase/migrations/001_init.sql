-- Qartly Studio — initial schema
-- Projects, ordered beats, render jobs, the monthly credit ledger, and the
-- private `qartly-renders` Storage bucket (served to the browser via signed URLs).
--
-- Access model: single-tenant studio. The Next.js server and Modal workers use the
-- service-role key (bypasses RLS). RLS is enabled with NO anon/authenticated policies,
-- so the public anon key can read/write nothing.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$ begin
  create type video_format   as enum ('documentary', '2d_anime', '3d_stylized', 'explainer', 'shorts');
  create type aspect_ratio   as enum ('16:9', '9:16');
  create type resolution_tier as enum ('1080p', '720p');
  create type render_mode    as enum ('still_ken_burns', 'ai_motion');
  create type model_id       as enum ('ltx_video', 'wan2_2', 'hunyuan_video', 'flux_schnell', 'google_flow');
  create type gpu_tier       as enum ('L4', 'A10', 'A100_40GB', 'A100_80GB', 'H100', 'CPU');
  create type camera_motion  as enum ('zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up', 'pan_down', 'static');
  create type beat_status    as enum ('draft', 'queued', 'rendering', 'ready', 'failed', 'awaiting_upload');
  create type project_status as enum ('draft', 'planned', 'rendering', 'stitching', 'exported', 'failed');
  create type job_kind       as enum ('beat', 'reroll', 'stitch');
  create type job_status     as enum ('queued', 'submitted', 'running', 'succeeded', 'failed', 'cancelled');
  create type ledger_kind    as enum ('reserve', 'settle', 'release', 'adjust');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------
create table if not exists public.projects (
  id                   uuid primary key default gen_random_uuid(),
  title                text not null check (char_length(title) between 1 and 200),
  format               video_format not null default 'documentary',
  aspect_ratio         aspect_ratio not null default '16:9',
  resolution           resolution_tier not null default '1080p',
  fps                  smallint not null default 24 check (fps in (24, 30)),
  motion_ratio         numeric(3,2) not null default 0.30 check (motion_ratio between 0 and 1),
  per_video_cap_usd    numeric(8,2) not null default 2.50 check (per_video_cap_usd between 0 and 28),
  default_motion_model model_id not null default 'ltx_video' check (default_motion_model <> 'flux_schnell'),
  default_motion_gpu   gpu_tier not null default 'L4',
  default_still_gpu    gpu_tier not null default 'L4',
  style_preset         text not null default 'cinematic_doc',
  voice                text not null default 'en-US-AndrewNeural',
  burn_captions        boolean not null default true,
  script               text not null default '',
  status               project_status not null default 'draft',
  final_video_path     text,
  final_srt_path       text,
  final_duration_sec   numeric(10,2),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists projects_updated_at_idx on public.projects (updated_at desc);

-- ---------------------------------------------------------------------------
-- Beats (ordered timeline — no fixed video length)
-- ---------------------------------------------------------------------------
create table if not exists public.beats (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references public.projects(id) on delete cascade,
  index           integer not null check (index >= 0),
  duration_sec    numeric(6,2) not null check (duration_sec > 0 and duration_sec <= 120),
  narration       text not null default '',
  visual_prompt   text not null default '',
  style_preset    text not null default 'cinematic_doc',
  camera_motion   camera_motion not null default 'zoom_in',
  render_mode     render_mode not null default 'still_ken_burns',
  model_id        model_id not null default 'flux_schnell',
  gpu_tier        gpu_tier not null default 'L4',
  seed            bigint not null default 0 check (seed between 0 and 2147483647),
  status          beat_status not null default 'draft',
  asset_path      text,
  cost_usd        numeric(12,6) not null default 0,
  locked          boolean not null default false,
  motion_priority numeric(3,2) not null default 0 check (motion_priority between 0 and 1),
  error           text,
  flow_meta       jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (project_id, index),
  -- Stills always render through Flux; motion beats never do.
  constraint beats_mode_model_ck check (
    (render_mode = 'still_ken_burns' and model_id = 'flux_schnell') or
    (render_mode = 'ai_motion' and model_id <> 'flux_schnell')
  ),
  -- GPU models need a GPU; Google Flow uploads are CPU-only.
  constraint beats_tier_ck check (
    (model_id = 'google_flow' and gpu_tier = 'CPU') or (model_id <> 'google_flow' and gpu_tier <> 'CPU')
  )
);

create index if not exists beats_project_idx on public.beats (project_id, index);

-- ---------------------------------------------------------------------------
-- Render jobs (one per GPU beat render / re-roll, one per CPU stitch)
-- ---------------------------------------------------------------------------
create table if not exists public.render_jobs (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.projects(id) on delete cascade,
  beat_id        uuid references public.beats(id) on delete set null,
  kind           job_kind not null,
  model_id       model_id,
  gpu_tier       gpu_tier not null,
  status         job_status not null default 'queued',
  estimated_usd  numeric(12,6) not null default 0,
  actual_usd     numeric(12,6),
  gpu_seconds    numeric(12,2),
  modal_call_id  text,
  error          text,
  created_at     timestamptz not null default now(),
  completed_at   timestamptz
);

create index if not exists render_jobs_project_idx on public.render_jobs (project_id, created_at desc);
create index if not exists render_jobs_active_idx on public.render_jobs (status) where status in ('queued', 'submitted', 'running');

-- ---------------------------------------------------------------------------
-- Credit ledger: reserve estimate at dispatch, settle (actual - estimate) on webhook,
-- release on submit failure. sum(amount_usd) per month = committed Modal spend.
-- ---------------------------------------------------------------------------
create table if not exists public.credit_ledger (
  id          uuid primary key default gen_random_uuid(),
  month       date not null check (extract(day from month) = 1),
  project_id  uuid references public.projects(id) on delete set null,
  job_id      uuid references public.render_jobs(id) on delete set null,
  kind        ledger_kind not null,
  amount_usd  numeric(12,6) not null,
  note        text,
  created_at  timestamptz not null default now()
);

create index if not exists credit_ledger_month_idx on public.credit_ledger (month);
create index if not exists credit_ledger_project_idx on public.credit_ledger (project_id);

-- Monthly spend view for ops / SQL editor.
create or replace view public.monthly_spend as
  select month,
         round(sum(amount_usd), 4)                         as spent_usd,
         28.00                                             as gpu_cap_usd,
         30.00                                             as credit_usd,
         round(greatest(0, 28.00 - sum(amount_usd)), 4)    as remaining_before_cap_usd
    from public.credit_ledger
   group by month
   order by month desc;

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists projects_touch on public.projects;
create trigger projects_touch before update on public.projects
  for each row execute function public.touch_updated_at();

drop trigger if exists beats_touch on public.beats;
create trigger beats_touch before update on public.beats
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: locked down; only the service role (server/workers) has access.
-- ---------------------------------------------------------------------------
alter table public.projects      enable row level security;
alter table public.beats         enable row level security;
alter table public.render_jobs   enable row level security;
alter table public.credit_ledger enable row level security;

revoke all on public.monthly_spend from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private bucket for stills, clips, Google Flow uploads and exports.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'qartly-renders',
  'qartly-renders',
  false,
  524288000, -- 500 MB
  array['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm', 'text/plain', 'application/x-subrip']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Explicit service-role policy (service role already bypasses RLS; kept for clarity).
-- No anon/authenticated policies: browsers only get time-limited signed URLs
-- (downloads) and signed upload URLs (Google Flow drop-ins) minted by the server.
drop policy if exists "qartly service role full access" on storage.objects;
create policy "qartly service role full access" on storage.objects
  for all to service_role
  using (bucket_id = 'qartly-renders')
  with check (bucket_id = 'qartly-renders');
