-- 002: per-beat source images (product photos such as kurti sets, reference frames).
--
-- * `qartly-uploads` is a PUBLIC bucket so the stitcher and the ComfyUI worker can fetch
--   images by their permanent public URL (stored in beats.source_image_url).
-- * Public buckets serve /storage/v1/object/public/... without any RLS policy, so no
--   anon SELECT policy is needed (one would also let the anon key LIST every object).
-- * No anon/authenticated INSERT policy: browsers upload through short-lived signed
--   upload URLs minted by the Next.js server with the service-role key, the same model
--   as the Google Flow drop-ins in 001_init.sql.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'qartly-uploads',
  'qartly-uploads',
  true,
  26214400, -- 25 MB
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Remove the permissive policies from earlier drafts of this migration, if present.
drop policy if exists "Public read qartly-uploads" on storage.objects;
drop policy if exists "Allow uploads qartly-uploads" on storage.objects;

drop policy if exists "qartly uploads service role full access" on storage.objects;
create policy "qartly uploads service role full access" on storage.objects
  for all to service_role
  using (bucket_id = 'qartly-uploads')
  with check (bucket_id = 'qartly-uploads');

-- Optional uploaded image per beat:
--   still_ken_burns beat → used directly as the still (smooth FFmpeg pan/zoom, $0 GPU)
--   ai_motion + ltx_video → first-frame conditioning for LTXVImgToVideo
alter table public.beats
  add column if not exists source_image_url text;
