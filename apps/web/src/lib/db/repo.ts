import type { Beat, LedgerEntry, Project, ProjectAsset, ProjectSummary, RenderJob } from "../types";

export type NewProject = Partial<Omit<Project, "id" | "created_at" | "updated_at" | "final_video_url" | "final_srt_url">> & {
  title: string;
};

export type BeatDraft = Omit<Beat, "id" | "project_id" | "created_at" | "updated_at" | "asset_url">;
export type BeatPatch = Partial<Omit<Beat, "id" | "project_id" | "created_at" | "updated_at" | "asset_url">>;
export type ProjectPatch = Partial<Omit<Project, "id" | "created_at" | "updated_at" | "final_video_url" | "final_srt_url">>;
export type NewJob = Omit<RenderJob, "id" | "created_at" | "completed_at" | "actual_usd" | "gpu_seconds" | "modal_call_id" | "error"> &
  Partial<Pick<RenderJob, "modal_call_id" | "error">>;
export type JobPatch = Partial<Omit<RenderJob, "id" | "project_id" | "created_at">>;
export type NewLedgerEntry = Omit<LedgerEntry, "id" | "created_at">;
export type NewAsset = Omit<ProjectAsset, "id" | "created_at">;

export interface Repo {
  readonly mode: "supabase" | "memory";

  /** All projects, or only one account's when accountId is given. */
  listProjects(accountId?: string): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<Project | null>;
  createProject(input: NewProject): Promise<Project>;
  updateProject(id: string, patch: ProjectPatch): Promise<Project>;
  deleteProject(id: string): Promise<void>;

  listBeats(projectId: string): Promise<Beat[]>;
  getBeat(id: string): Promise<Beat | null>;
  replaceBeats(projectId: string, beats: BeatDraft[]): Promise<Beat[]>;
  updateBeat(id: string, patch: BeatPatch): Promise<Beat>;

  createJob(job: NewJob): Promise<RenderJob>;
  getJob(id: string): Promise<RenderJob | null>;
  updateJob(id: string, patch: JobPatch): Promise<RenderJob>;
  listJobs(projectId: string, limit?: number): Promise<RenderJob[]>;

  listAssets(projectId: string): Promise<ProjectAsset[]>;
  getAsset(id: string): Promise<ProjectAsset | null>;
  createAsset(asset: NewAsset): Promise<ProjectAsset>;
  updateAsset(id: string, patch: Partial<Pick<ProjectAsset, "kind" | "label">>): Promise<ProjectAsset>;
  deleteAsset(id: string): Promise<void>;
  /** Recent jobs across an account's projects (usage history). */
  listAccountJobs(accountId: string, limit?: number): Promise<RenderJob[]>;
  /** Deletes objects from a storage bucket (best effort). */
  removeObjects(paths: string[], bucket: string): Promise<void>;

  addLedgerEntry(entry: NewLedgerEntry): Promise<void>;
  monthlySpend(month: string): Promise<number>;
  projectSpend(projectId: string): Promise<number>;

  /** Signed GET URLs for storage paths (null-safe). */
  signUrls(paths: string[], expiresInSec?: number): Promise<Record<string, string>>;
  /** URL the browser can PUT a file to directly (defaults to the private renders bucket). */
  createUploadUrl(path: string, bucket?: string): Promise<{ url: string; method: "PUT" }>;
  /** Permanent public URL for an object in a public bucket (e.g. qartly-uploads). */
  publicUrl(path: string, bucket: string): string;
}

export class NotFoundError extends Error {
  status = 404;
}
