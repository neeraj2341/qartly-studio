import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Beat, Project, ProjectAsset, ProjectSummary, RenderJob } from "../types";
import { projectDefaults } from "./defaults";
import {
  NotFoundError,
  type BeatDraft,
  type BeatPatch,
  type JobPatch,
  type NewJob,
  type NewAsset,
  type NewLedgerEntry,
  type NewProject,
  type ProjectPatch,
  type Repo,
} from "./repo";

export const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "qartly-renders";
/** Public bucket for per-beat source images. */
export const UPLOADS_BUCKET = process.env.SUPABASE_UPLOADS_BUCKET || "qartly-uploads";

const num = (v: unknown, d = 0) => (v === null || v === undefined || v === "" ? d : Number(v));

function toProject(r: Record<string, unknown>): Project {
  return {
    ...(r as unknown as Project),
    motion_ratio: num(r.motion_ratio, 0.3),
    per_video_cap_usd: num(r.per_video_cap_usd, 2.5),
    fps: num(r.fps, 24) as Project["fps"],
    final_duration_sec: r.final_duration_sec == null ? null : num(r.final_duration_sec),
    language: (r.language as string | undefined) ?? "en",
    account_id: (r.account_id as string | null | undefined) ?? null,
    final_video_url: null,
    final_srt_url: null,
  };
}

function toBeat(r: Record<string, unknown>): Beat {
  return {
    ...(r as unknown as Beat),
    duration_sec: num(r.duration_sec),
    seed: num(r.seed),
    cost_usd: num(r.cost_usd),
    motion_priority: num(r.motion_priority),
    asset_url: null,
    source_image_url: (r.source_image_url as string | null | undefined) ?? null,
    language: (r.language as string | null | undefined) ?? null,
    asset_ids: (r.asset_ids as string[] | null | undefined) ?? [],
  };
}

function toJob(r: Record<string, unknown>): RenderJob {
  return {
    ...(r as unknown as RenderJob),
    estimated_usd: num(r.estimated_usd),
    actual_usd: r.actual_usd == null ? null : num(r.actual_usd),
    gpu_seconds: r.gpu_seconds == null ? null : num(r.gpu_seconds),
    credits: num(r.credits),
  };
}

export class SupabaseRepo implements Repo {
  readonly mode = "supabase" as const;
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  private check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
    if (res.error) throw new Error(`Supabase ${what}: ${res.error.message}`);
    if (res.data === null) throw new NotFoundError(`${what}: not found`);
    return res.data;
  }

  async listProjects(accountId?: string): Promise<ProjectSummary[]> {
    let q = this.db.from("projects").select("*, beats(duration_sec), credit_ledger(amount_usd)");
    if (accountId) q = q.eq("account_id", accountId);
    const rows = this.check(await q.order("updated_at", { ascending: false }), "list projects") as Record<string, unknown>[];
    return rows.map((r) => {
      const beats = (r.beats as { duration_sec: number }[] | null) ?? [];
      const ledger = (r.credit_ledger as { amount_usd: number }[] | null) ?? [];
      const { beats: _b, credit_ledger: _l, ...rest } = r;
      return {
        ...toProject(rest),
        beat_count: beats.length,
        total_duration_sec: beats.reduce((s, b) => s + num(b.duration_sec), 0),
        spent_usd: ledger.reduce((s, l) => s + num(l.amount_usd), 0),
      };
    });
  }

  async getProject(id: string): Promise<Project | null> {
    const { data, error } = await this.db.from("projects").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Supabase get project: ${error.message}`);
    return data ? toProject(data) : null;
  }

  async createProject(input: NewProject): Promise<Project> {
    const row = projectDefaults(input);
    return toProject(this.check(await this.db.from("projects").insert(row).select("*").single(), "create project"));
  }

  async updateProject(id: string, patch: ProjectPatch): Promise<Project> {
    return toProject(
      this.check(
        await this.db.from("projects").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("*").single(),
        "update project",
      ),
    );
  }

  async deleteProject(id: string): Promise<void> {
    const { error } = await this.db.from("projects").delete().eq("id", id);
    if (error) throw new Error(`Supabase delete project: ${error.message}`);
  }

  async listBeats(projectId: string): Promise<Beat[]> {
    const rows = this.check(
      await this.db.from("beats").select("*").eq("project_id", projectId).order("index", { ascending: true }),
      "list beats",
    );
    return rows.map(toBeat);
  }

  async getBeat(id: string): Promise<Beat | null> {
    const { data, error } = await this.db.from("beats").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Supabase get beat: ${error.message}`);
    return data ? toBeat(data) : null;
  }

  async replaceBeats(projectId: string, beats: BeatDraft[]): Promise<Beat[]> {
    const del = await this.db.from("beats").delete().eq("project_id", projectId);
    if (del.error) throw new Error(`Supabase delete beats: ${del.error.message}`);
    if (!beats.length) return [];
    const rows = beats.map((b) => ({ ...b, project_id: projectId }));
    const inserted = this.check(await this.db.from("beats").insert(rows).select("*"), "insert beats");
    return inserted.map(toBeat).sort((a, b) => a.index - b.index);
  }

  async updateBeat(id: string, patch: BeatPatch): Promise<Beat> {
    return toBeat(
      this.check(
        await this.db.from("beats").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("*").single(),
        "update beat",
      ),
    );
  }

  async createJob(job: NewJob): Promise<RenderJob> {
    return toJob(this.check(await this.db.from("render_jobs").insert(job).select("*").single(), "create job"));
  }

  async getJob(id: string): Promise<RenderJob | null> {
    const { data, error } = await this.db.from("render_jobs").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Supabase get job: ${error.message}`);
    return data ? toJob(data) : null;
  }

  async updateJob(id: string, patch: JobPatch): Promise<RenderJob> {
    return toJob(this.check(await this.db.from("render_jobs").update(patch).eq("id", id).select("*").single(), "update job"));
  }

  async listJobs(projectId: string, limit = 50): Promise<RenderJob[]> {
    const rows = this.check(
      await this.db.from("render_jobs").select("*").eq("project_id", projectId).order("created_at", { ascending: false }).limit(limit),
      "list jobs",
    );
    return rows.map(toJob);
  }

  async listAssets(projectId: string): Promise<ProjectAsset[]> {
    const rows = this.check(
      await this.db.from("project_assets").select("*").eq("project_id", projectId).order("created_at", { ascending: true }),
      "list assets",
    );
    return rows as ProjectAsset[];
  }

  async getAsset(id: string): Promise<ProjectAsset | null> {
    const { data, error } = await this.db.from("project_assets").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Supabase get asset: ${error.message}`);
    return (data as ProjectAsset | null) ?? null;
  }

  async createAsset(asset: NewAsset): Promise<ProjectAsset> {
    return this.check(await this.db.from("project_assets").insert(asset).select("*").single(), "create asset") as ProjectAsset;
  }

  async updateAsset(id: string, patch: Partial<Pick<ProjectAsset, "kind" | "label">>): Promise<ProjectAsset> {
    return this.check(await this.db.from("project_assets").update(patch).eq("id", id).select("*").single(), "update asset") as ProjectAsset;
  }

  async deleteAsset(id: string): Promise<void> {
    const { error } = await this.db.from("project_assets").delete().eq("id", id);
    if (error) throw new Error(`Supabase delete asset: ${error.message}`);
  }

  async listAccountJobs(accountId: string, limit = 50): Promise<RenderJob[]> {
    const rows = this.check(
      await this.db.from("render_jobs").select("*").eq("account_id", accountId).order("created_at", { ascending: false }).limit(limit),
      "account jobs",
    );
    return rows.map(toJob);
  }

  async removeObjects(paths: string[], bucket: string): Promise<void> {
    const list = paths.filter(Boolean);
    if (!list.length) return;
    const { error } = await this.db.storage.from(bucket).remove(list);
    if (error) console.warn(`[qartly] storage remove failed: ${error.message}`);
  }

  async addLedgerEntry(entry: NewLedgerEntry): Promise<void> {
    const { error } = await this.db.from("credit_ledger").insert(entry);
    if (error) throw new Error(`Supabase ledger insert: ${error.message}`);
  }

  async monthlySpend(month: string): Promise<number> {
    const rows = this.check(await this.db.from("credit_ledger").select("amount_usd").eq("month", month), "monthly spend");
    return rows.reduce((s, r) => s + num(r.amount_usd), 0);
  }

  async projectSpend(projectId: string): Promise<number> {
    const rows = this.check(await this.db.from("credit_ledger").select("amount_usd").eq("project_id", projectId), "project spend");
    return rows.reduce((s, r) => s + num(r.amount_usd), 0);
  }

  async signUrls(paths: string[], expiresInSec = 3600): Promise<Record<string, string>> {
    const unique = [...new Set(paths.filter(Boolean))];
    if (!unique.length) return {};
    const { data, error } = await this.db.storage.from(BUCKET).createSignedUrls(unique, expiresInSec);
    if (error) throw new Error(`Supabase sign URLs: ${error.message}`);
    const out: Record<string, string> = {};
    for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
    return out;
  }

  async createUploadUrl(path: string, bucket = BUCKET): Promise<{ url: string; method: "PUT" }> {
    const { data, error } = await this.db.storage.from(bucket).createSignedUploadUrl(path, { upsert: true });
    if (error || !data) throw new Error(`Supabase upload URL: ${error?.message ?? "no data"}`);
    return { url: data.signedUrl, method: "PUT" };
  }

  publicUrl(path: string, bucket: string): string {
    return this.db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }
}
