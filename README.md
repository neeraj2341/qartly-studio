# Qartly Studio — Cloud AI Video Generator (PC + Android)

Script → typed **Beats** → GPU renders on **Modal** (headless ComfyUI) → CPU stitch (edge-tts + FFmpeg) → **MP4 + SRT**.
Any length, from a 15 s Short to a 20+ minute documentary. Spend is capped per video and per month.

```
apps/web/              Next.js 15 Studio (App Router, TS, Tailwind v4, PWA) → Render
workers/modal/         Python 3.11 Modal app: ComfyUI GPU worker, CPU stitcher, weight downloader
  workflows/*.json     ComfyUI API-format templates (flux_schnell, ltx_video, ltx_i2v, wan2_2, hunyuan_video)
supabase/migrations/   Postgres schema + private `qartly-renders` and public `qartly-uploads` buckets
```

## How it works

| Step | Where | What happens |
|---|---|---|
| Plan | `POST /api/beats/plan` | Gemini (`@google/genai`, structured JSON) splits the script into ordered beats: narration, visual prompt, duration, camera move, motion priority. No fixed length. |
| Motion ratio | `PATCH /api/projects/:id` | `motion_ratio` (default 0.30) marks ~30% of beats `ai_motion`, preferring the hook and high-priority beats. The rest are `still_ken_burns`. Locked beats and Google Flow beats are left alone. |
| Pre-flight | `POST /api/jobs/dispatch {dryRun:true}` | Estimates USD per beat: model speed × GPU rate + cold start + weight load + 20 s scaledown. Caps are checked before anything is sent. |
| Render | `POST /api/jobs/dispatch` | Each beat reserves its estimate in `credit_ledger`, then goes to the Modal `submit` endpoint, which starts `ComfyWorker.with_options(gpu=…)`. |
| Callback | `POST /api/webhooks/modal` | The worker reports actual GPU seconds and USD. The ledger records `actual − estimate`, so the ledger total always equals real spend. |
| Re-roll | `POST /api/jobs/reroll` | Renders **only that beat** again, with a new seed and/or a different model or GPU. When it finishes, only the cheap CPU stitch runs again. |
| Export | `POST /api/jobs/stitch` | A YPP quality linter runs first, then CPU Modal: edge-tts per beat, word-timed SRT, `zoompan` Ken Burns, FPS/size normalization, audio mix, burned-in or separate captions. |

### Cost guardrails (enforced in code)
- No `region=` on any `@app.function` / `@app.cls`. No `modal.Sandbox` anywhere.
- `scaledown_window=20` on every worker, and `max_containers=1` per GPU tier. Jobs queue on one warm container, so each tier pays one cold start.
- Per-video cap: user-configurable, default **$2.50**.
- Monthly ledger: once committed spend reaches **$28.00** of the $30.00 Starter credit, new GPU dispatches are blocked. CPU stitching still works.
- Video models render at native ~720p (cheap). Stills render at full output resolution. The stitcher upscales to 1080p.

| GPU tier | $/s | VRAM | Good for |
|---|---|---|---|
| L4 | 0.000206 | 24 GB | Flux stills, LTX-Video |
| A10 | 0.000275 | 24 GB | Flux, LTX |
| A100_40GB | 0.000608 | 40 GB | HunyuanVideo, Wan 2.2 (min) |
| A100_80GB | 0.000747 | 80 GB | Wan 2.2 hero shots |
| H100 | 0.001192 | 80 GB | Fastest Wan / Hunyuan |
| CPU | 0.0000131 /core-s | — | FFmpeg + TTS stitch |

---

## 1. Prerequisites

- Node.js ≥ 20.9 (22 LTS recommended) and npm
- Python 3.11+ with `pip install -r workers/modal/requirements.txt` (installs `modal` and `fastapi`)
- Accounts: [Supabase](https://supabase.com), [Modal](https://modal.com) (Starter, $30/mo credit), [Google AI Studio](https://aistudio.google.com/apikey) key, and [Render](https://render.com) for hosting

Generate two shared secrets:

```bash
openssl rand -hex 32   # → MODAL_DISPATCH_TOKEN
openssl rand -hex 32   # → MODAL_WEBHOOK_SECRET
```

## 2. Supabase

```bash
# Option A — Supabase CLI
npm i -g supabase
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push            # applies 001_init.sql, 002_uploads_i2v.sql, 003_accounts_billing_i18n_assets.sql

# Option B — paste 001, 002, then 003 into Dashboard → SQL Editor → Run (in order)
```

This creates `projects`, `beats` (incl. `source_image_url`), `render_jobs`, `credit_ledger`, the `monthly_spend` view, the private `qartly-renders` bucket, and the public `qartly-uploads` bucket for per-beat images (25 MB, JPG/PNG/WebP).
RLS is enabled with no public policies. The server and workers use the service-role key, and browsers only get signed URLs.

`003_accounts_billing_i18n_assets.sql` adds `accounts`, the append-only credit wallet `account_credit_transactions` (with the `account_balances` view and the atomic `qartly_debit_credits` / `qartly_grant_credits` functions), `billing_events` (webhook idempotency), `project_assets` (the photo tray), `projects.language` / `account_id`, `beats.language` / `asset_ids`, and `render_jobs.account_id` / `credits`. **Apply it before deploying this version** — the app writes these columns.

## 3. Modal workers

```bash
cd workers/modal                      # run Modal commands from INSIDE this folder
pip install -r requirements.txt
modal setup                           # one-time auth

# Secrets used by the workers (same values as the web app)
modal secret create qartly-secrets \
  SUPABASE_URL=https://YOUR-PROJECT.supabase.co \
  SUPABASE_SERVICE_ROLE_KEY=eyJ... \
  MODAL_DISPATCH_TOKEN=<hex> \
  MODAL_WEBHOOK_SECRET=<hex> \
  HF_TOKEN=hf_...                     # optional

# One-time: download FP8 weights into the qartly-models-vol volume (CPU only, ~75 GB total)
modal run download_models.py                                  # all models
modal run download_models.py --only flux_schnell,ltx_video    # or start small (~20 GB)

# Deploy the app: submit endpoint + ComfyWorker + stitch_video
modal deploy modal_app.py
```

`modal deploy` prints the endpoint URL, for example `https://<workspace>--qartly-studio-submit.modal.run`. Use it as `MODAL_SUBMIT_URL`.

> Windows PowerShell: put the `modal secret create` arguments on one line, or use a backtick `` ` `` to continue lines.
> Pin ComfyUI for reproducible images with `QARTLY_COMFYUI_REF=v0.3.xx modal deploy modal_app.py`. The workflows need the core `CreateVideo`/`SaveVideo` nodes.

### Workflow templates
`workers/modal/workflows/<model_id>.json` are ComfyUI **API-format** graphs. Placeholders are filled per job:
`{{PROMPT}} {{NEGATIVE}} {{SEED}} {{WIDTH}} {{HEIGHT}} {{FRAMES}} {{FPS}} {{FILENAME_PREFIX}}`.
To swap in your own workflow, export it from ComfyUI with *Save (API)* and replace the literal values with placeholders. The `_qartly` key is metadata and is removed before submission.

| model_id | Weights (→ `/models/…`) | Native | Frames |
|---|---|---|---|
| `flux_schnell` | `checkpoints/flux1-schnell-fp8` | output res | 1 |
| `ltx_video` | `checkpoints/ltx-video-2b-v0.9.5` + `text_encoders/t5xxl_fp8_e4m3fn` | 1280×704 @24 | 8k+1, ≤10 s |
| `wan2_2` | high/low-noise 14B FP8 + umt5 FP8 + wan 2.1 VAE | 1280×720 @16 | 4k+1, ≤5 s |
| `hunyuan_video` | 720 cfg-distill FP8 + clip_l + llava FP8 + VAE | 960×544 @24 | 4k+1, ≤5 s |

Beats longer than a model's maximum clip are slowed by up to 1.5× in the stitcher, then the last frame is held. The linter flags holds over 12 s.

## 4. Web app (local)

```bash
cd apps/web
cp ../../.env.example .env.local      # fill in values (PowerShell: Copy-Item ..\..\.env.example .env.local)
npm install
npm run dev                           # http://localhost:3000
```

- **No Supabase env?** The app runs on an in-memory store so you can try planning, the motion ratio, estimates and linting. Data resets on restart, and GPU dispatch is disabled.
- **Webhooks to localhost:** Modal must be able to reach `APP_BASE_URL`. Use a tunnel such as `cloudflared tunnel --url http://localhost:3000` and set `APP_BASE_URL` to the tunnel URL.

```bash
npm run build && npm start            # production build
npm run typecheck
```

## 5. Deploy to Render

The repo includes `render.yaml` (a Blueprint):

1. Push the repo to GitHub.
2. In Render, go to **New → Blueprint**, pick the repo, and fill in the `sync: false` env vars (same keys as `.env.example`).
3. Set `APP_BASE_URL` to the Render URL, e.g. `https://qartly-studio.onrender.com`. Set `STUDIO_PASSWORD` (required: in production the studio returns 503 until it is set).

Manual alternative: create a Web Service with root dir `apps/web`, build command `npm ci && npm run build`, and start command `npm start`.

## 6. Install on Windows / Android (PWA)

- **Windows (Edge/Chrome):** open the site, then go to ⋯ → *Apps* → *Install Qartly Studio*.
- **Android (Moto Pad 60 Neo / phones, Chrome):** open the menu and tap *Add to Home screen* / *Install app*.

Landscape tablets and desktops get the 3-pane editor: Script · Timeline · Cost & Export. Portrait tablets and phones get a stacked layout with a bottom tab bar and touch-sized controls.

## 7. Google Flow drop-ins

Set a beat's model to **Google Flow (upload)**, then drop the clip on its card. The browser checks aspect ratio (must match the project), resolution (≥720p), duration, and measured frame rate. The clip uploads straight to Supabase through a signed URL and costs $0 GPU. The stitcher conforms FPS and resolution, and mixes any native clip audio under the narration at −12 dB.

## 7b. Per-beat image uploads

Every non-Flow beat card has an **Upload image** dropzone (JPG/PNG/WebP, ≤25 MB, ≥512 px). The browser uploads to the public `qartly-uploads` bucket through a server-minted signed URL, and the public URL is saved in `beats.source_image_url`.

- **Still · Ken Burns beat:** the image *is* the still. No Flux render, $0 GPU, and the beat is ready right away. The stitcher fixes EXIF rotation, builds a 3× supersampled canvas (cover-crop, or the whole photo over a blurred fill when the aspect ratio differs by >15%), and applies an eased (smoothstep) pan/zoom along the beat's camera move.
- **AI Motion + LTX-Video:** image-to-video. The worker downloads the image into ComfyUI's input folder and runs `workflows/ltx_i2v.json` (`LTXVImgToVideo`, strength 0.8, width/height multiples of 32, 8n+1 frames). Wan 2.2 / HunyuanVideo still render text-to-video and ignore the image (the card says so).
- **Remove image** puts the beat back on the normal Flux still or text-to-video path.

## 7c. Photo tray (model + product shots)

Step 1 has a **Photos** tray. Upload model, product or other shots once (stored in `qartly-uploads`, tracked in `project_assets`), then tick them on any scene:

- **One photo:** it becomes the scene's image. A still costs $0 GPU; AI Motion on LTX-Video animates from it.
- **Several photos → Combine into one frame:** the browser composes them on a canvas (model fills the frame, product sits on a clean card in the lower corner; otherwise an even split) and uploads one image. That's one still or **one** image-to-video job, never one per photo.
- **Several photos → Split:** the scene becomes one $0 photo scene per image, with the narration divided at sentence boundaries and the length kept.

## 7d. Languages

Each project has a language (English, Hindi, Bengali, Marathi, Tamil, Telugu, Japanese, Chinese, Korean, Spanish, French, German, Portuguese, Arabic). It drives:
- **Planning:** Gemini writes narration in that language (visual prompts stay English) and sizes scenes with that language's speaking pace. CJK pace is counted in characters.
- **Voice:** the narrator is limited to matching edge-tts voices. A scene can override the language, and then it uses a voice for that language.
- **Translate:** changing the language with existing scenes translates every narration line (`POST /api/beats/translate`) and re-times scenes. Longer translations stretch to fit the voice; shorter ones trim dead air. The stitcher also extends any scene whose voiceover runs long.
- **Captions:** strict UTF-8 SRT (no BOM, LF line endings, uploaded as `application/x-subrip; charset=utf-8`), burned in with a Noto font for the script (the stitch image installs `fonts-noto-core` and `fonts-noto-cjk`). Japanese and Chinese cues are built from characters. **Redeploy Modal** (`modal deploy modal_app.py`) to get the fonts and per-scene voices.

## 8. YouTube monetization quality check

Before export the linter flags:
- 2+ consecutive stills with the same camera move (warning; 3+ is an error)
- any stretch over 12 s without a new visual (a single still, or a held frame after a short AI clip)
- beats missing narration
- unrendered beats

Errors block export unless you tick *Export anyway*. The checks are written for the YPP standards taking effect **Feb 1, 2027**.

## 9. Accounts, credits & payments

**Sign-in.** Email one-time code via Supabase Auth, then an HMAC-signed `qartly_session` cookie. Links in emails return to `{base}/api/auth/confirm`, where `{base}` is:
- **Production:** `APP_BASE_URL`, else `RENDER_EXTERNAL_URL`, e.g. `https://qartly-studio.onrender.com`. Never localhost.
- **Local dev:** the origin you're browsing, e.g. `http://localhost:3000`, even if `.env.local` still has the production `APP_BASE_URL`.

Supabase → Authentication → **URL Configuration**:
- **Site URL:** `https://qartly-studio.onrender.com`
- **Redirect URLs:** `https://qartly-studio.onrender.com/**` and `http://localhost:3000/**`. Without them, Supabase falls back to the Site URL; the app still recovers, but the local-dev link opens production.

Supabase → Authentication → **Email Templates**: show the code, and link with `{{ .RedirectTo }}`.

*Magic Link*:
```html
<h2>Your Qartly sign-in code: {{ .Token }}</h2>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=magiclink">Or tap to sign in</a></p>
```
*Confirm signup* (first sign-in of a new email): same, with `&type=signup`.

How the app handles each kind of return:
- **Link lands on the root.** If `RedirectTo` fell back to the Site URL root (`/?token_hash=…`), the middleware forwards it to `/api/auth/confirm`.
- **Unedited templates.** The default `{{ .ConfirmationURL }}` returns `#access_token=…`. `AuthHashHandler` exchanges it via `POST /api/auth/session`, after Supabase validates it, and removes the token from the address bar.
- **Expired or used links.** `#error_code=otp_expired` (or `?error_code=…`) shows "link expired — request a new code" on `/account`.

Local dev without Supabase accepts code `000000`.

**Paywall.** With `PAYWALL_ENABLED=false` (the default) nothing changes: no sign-in, no charges. With `true`:
- Creating, rendering, re-trying and exporting need a signed-in account.
- Each GPU scene and each export is priced in whole credits (1 credit = US$0.004 of estimated compute, rounded up, minimum 1). Credits are debited atomically when the job is dispatched and refunded automatically if it fails or can't start.
- Users only see their own projects. The Modal per-video and monthly caps still apply to everyone.
- **Founder bypass:** accounts in `FOUNDER_EMAILS` (or `accounts.is_founder = true`, set by hand in SQL) are never charged and see every project, so your own testing stays unblocked. The env list is checked on every request; removing an email revokes the bypass immediately.
- **Access gate:** in production, the middleware returns 503 when `STUDIO_PASSWORD` is unset and the paywall is off (fail-closed). With `PAYWALL_ENABLED=true`, sign-in and credits are the gate, so you can leave `STUDIO_PASSWORD` unset to open the app to customers. Set it as well for a password-protected private beta.
- **Paywall off:** nothing needs an account. If the accounts tables are unavailable (for example, migration 003 isn't applied yet), signed-in sessions fall back to anonymous instead of breaking renders.

**Pricing.** `lib/billing/catalog.ts` holds fixed, clean price points per currency:

| Item | Credits | ₹ INR | ¥ JPY | $ USD |
|---|---|---|---|---|
| Starter pack | 250 | 249 | 480 | 3 |
| Creator pack | 800 | 699 | 1,480 | 9 |
| Pro monthly | 2,500 / month | 1,499 | 2,980 | 19 |

The currency is picked from the account preference, then a manual switch (cookie), then the visitor's country (CDN geo headers, then the Accept-Language region: IN → INR, JP → JPY, everything else → USD). `/pricing` has the switcher, a live estimator, real examples priced by the same engine, and a billing FAQ.

**Dodo Payments** (`lib/billing/dodo.ts`, behind the `BillingAdapter` interface in `lib/billing/types.ts`; add another provider in `lib/billing/index.ts`):
1. In Dodo, create one product per item × currency (one-time for packs, subscription for Pro) at the prices above. Put the ids in `DODO_PRODUCT_IDS`.
2. Add a webhook endpoint `${APP_BASE_URL}/api/webhooks/billing` for `payment.*`, `subscription.*` and `refund.*`, then copy its secret to `DODO_PAYMENTS_WEBHOOK_KEY`.
3. Set `DODO_PAYMENTS_API_KEY` and `DODO_PAYMENTS_ENVIRONMENT` (`test_mode` / `live_mode`).
   - **Test mode (the default):** if the variable is unset or anything other than `live_mode`, every call goes to `https://test.dodopayments.com`, and the pricing, account and upgrade screens show a **Test Mode** badge. Use the test-mode API key and webhook secret; live keys are rejected there.
   - **Setup errors:** a missing API key, a missing `DODO_PRODUCT_IDS` entry, an unknown `BILLING_PROVIDER` or a rejected key all return `503 {"error":"Billing checkout is in test setup mode","details":{"code":"billing_not_configured",…}}` instead of a 500.
   - **Going live:** switch to `live_mode` and swap in the live key, webhook secret and product ids together.

Checkout uses `POST /checkouts` (metadata carries `account_id` and `item_id`). The portal uses `POST /customers/{id}/customer-portal/session`.

**Webhooks.**
- **Verification.** Standard Webhooks HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{raw body}`, compared in constant time against each `v1,<base64>` entry in `webhook-signature`, with a 5-minute timestamp tolerance. The key is the base64 secret after `whsec_`. If `DODO_PAYMENTS_BUSINESS_ID` is set, events for another `business_id` are rejected.
- **Parsing.** Every field of the envelope (`business_id`, `type`, `timestamp`, `data.payload_type`) and of `data` is type-checked and optional. An event whose `type` family doesn't match `data.payload_type` is recorded but not applied.
- **Idempotency.** The event id (`webhook-id`) is stored in `billing_events` before it is applied, and each grant has its own key, so retries and duplicates never double-credit.

| Event | Effect |
|---|---|
| `payment.succeeded` (pack, no `subscription_id`) | +pack credits, key `pay:{payment_id}` |
| `subscription.active` / `subscription.renewed` | plan active, `next_billing_date` saved, +plan credits once per period (key `sub:{subscription_id}:{next_billing_date}`; `active` without a date uses `initial`) |
| `subscription.updated` | status sync from `data.status` only, never credits |
| `subscription.on_hold` / `subscription.past_due` | plan "Payment needed" (grace end `past_due_ends_at` noted); existing credits stay |
| `subscription.failed` / `cancelled` / `expired` | plan status updated; existing credits stay |
| `refund.succeeded` (full, `status` succeeded) | reverses the original pack grant, found by `payment_id`, so payloads without `customer`/`metadata` still work |
| `refund.succeeded` (`is_partial: true`) | recorded only, flagged for manual review |
| `refund.failed`, others | recorded only |

**Account page** (`/account`): sign-in and profile, plan, balance and status, top-up and *Manage billing* (portal), default currency, language, format and shape, usage history (wallet and jobs), and exports and media (download MP4/SRT, delete an export, delete a project and its stored files).

## API reference

| Route | Body | Notes |
|---|---|---|
| `GET/POST /api/projects` | `{title, format, aspect_ratio, fps}` | list + monthly spend / create |
| `GET/PATCH/DELETE /api/projects/:id` | project fields | changing `motion_ratio` rebalances unlocked beats |
| `POST /api/beats/plan` | `{projectId, script, targetDurationSec?}` | Gemini planner; replaces the timeline |
| `PATCH /api/beats/:id` | beat fields | model/GPU override, seed, lock, text |
| `POST /api/jobs/dispatch` | `{projectId, dryRun?, includeReady?, beatIds?, confirmedTotalUsd?}` | pre-flight + caps → Modal |
| `POST /api/jobs/reroll` | `{beatId, newSeed?, model_id?, gpu_tier?, dryRun?}` | single beat; auto re-stitch on success |
| `POST /api/jobs/stitch` | `{projectId, force?, dryRun?}` | linter + CPU stitch |
| `POST /api/uploads/flow` (+`/complete`) | clip metadata / `{beatId, path, meta}` | signed direct upload |
| `POST /api/webhooks/modal` | `Authorization: Bearer $MODAL_WEBHOOK_SECRET` | `started` / `succeeded` / `failed` + actual cost |
| `GET /api/ledger?projectId=` | — | spend snapshot |
| `POST /api/beats/translate` | `{projectId, language}` | translate narration + re-time scenes |
| `POST /api/beats/:id/split` | — | one $0 photo scene per assigned tray photo |
| `GET/POST /api/projects/:id/assets` (+`/complete`) | image metadata / `{path, kind}` | photo tray upload |
| `PATCH/DELETE /api/assets/:id` | `{kind?, label?}` | retag / remove (unassigns scenes, deletes file) |
| `POST /api/auth/signin` · `/verify` · `/session` · `/signout`, `GET /api/auth/confirm` | `{email}` / `{email, code}` / `{access_token}` | email OTP + magic-link sessions |
| `GET/PATCH /api/account` | `{currency?, language?, display_name?, default_format?, default_aspect?}` | summary + preferences |
| `GET /api/account/activity` · `GET/DELETE /api/account/media` | — | usage history · exports |
| `POST /api/billing/checkout` | `{itemId, currency, returnTo?}` | hosted checkout URL |
| `POST /api/billing/portal` | — | customer portal URL |
| `POST /api/webhooks/billing` | Standard Webhooks headers | idempotent credit grants |
