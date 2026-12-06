// In-memory repo used when Supabase env vars are absent (local UI development only).
// Data is lost on server restart; uploaded files live in the OS temp dir.
import { randomUUID } from "node:crypto";
import type { Beat, LedgerEntry, Project, ProjectAsset, ProjectSummary, RenderJob } from "../types";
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

interface MemState {
  projects: Map<string, Project>;
  beats: Map<string, Beat>;
  jobs: Map<string, RenderJob>;
  ledger: LedgerEntry[];
  assets?: Map<string, ProjectAsset>;
}

const g = globalThis as unknown as { __qartlyMem?: MemState };
const state: MemState = (g.__qartlyMem ??= { projects: new Map(), beats: new Map(), jobs: new Map(), ledger: [] });
const now = () => new Date().toISOString();

function must<T>(v: T | undefined, what: string): T {
  if (!v) throw new NotFoundError(`${what} not found`);
  return v;
}

export class MemoryRepo implements Repo {
  readonly mode = "memory" as const;

  private get assets() {
    return (state.assets ??= new Map());
  }

  async listProjects(accountId?: string): Promise<ProjectSummary[]> {
    return [...state.projects.values()]
      .filter((p) => !accountId || p.account_id === accountId)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((p) => {
        const beats = [...state.beats.values()].filter((b) => b.project_id === p.id);
        return {
          ...p,
          beat_count: beats.length,
          total_duration_sec: beats.reduce((s, b) => s + b.duration_sec, 0),
          spent_usd: state.ledger.filter((l) => l.project_id === p.id).reduce((s, l) => s + l.amount_usd, 0),
        };
      });
  }

  async getProject(id: string) {
    const p = state.projects.get(id);
    return p ? { ...p } : null;
  }

  async createProject(input: NewProject): Promise<Project> {
    const p: Project = { ...projectDefaults(input), id: randomUUID(), created_at: now(), updated_at: now(), final_video_url: null, final_srt_url: null };
    state.projects.set(p.id, p);
    return { ...p };
  }

  async updateProject(id: string, patch: ProjectPatch): Promise<Project> {
    const p = { ...must(state.projects.get(id), "project"), ...patch, updated_at: now() };
    state.projects.set(id, p);
    return { ...p };
  }

  async deleteProject(id: string) {
    state.projects.delete(id);
    for (const [k, b] of state.beats) if (b.project_id === id) state.beats.delete(k);
    for (const [k, j] of state.jobs) if (j.project_id === id) state.jobs.delete(k);
  }

  async listBeats(projectId: string) {
    return [...state.beats.values()].filter((b) => b.project_id === projectId).sort((a, b) => a.index - b.index).map((b) => ({ ...b }));
  }

  async getBeat(id: string) {
    const b = state.beats.get(id);
    return b ? { ...b } : null;
  }

  async replaceBeats(projectId: string, beats: BeatDraft[]) {
    for (const [k, b] of state.beats) if (b.project_id === projectId) state.beats.delete(k);
    const out = beats.map((d) => {
      const b: Beat = { ...d, id: randomUUID(), project_id: projectId, asset_url: null, created_at: now(), updated_at: now() };
      state.beats.set(b.id, b);
      return { ...b };
    });
    return out.sort((a, b) => a.index - b.index);
  }

  async updateBeat(id: string, patch: BeatPatch) {
    const b = { ...must(state.beats.get(id), "beat"), ...patch, updated_at: now() };
    state.beats.set(id, b);
    return { ...b };
  }

  async createJob(job: NewJob) {
    const j: RenderJob = {
      modal_call_id: null,
      error: null,
      ...job,
      id: randomUUID(),
      actual_usd: null,
      gpu_seconds: null,
      created_at: now(),
      completed_at: null,
    };
    state.jobs.set(j.id, j);
    return { ...j };
  }

  async getJob(id: string) {
    const j = state.jobs.get(id);
    return j ? { ...j } : null;
  }

  async updateJob(id: string, patch: JobPatch) {
    const j = { ...must(state.jobs.get(id), "job"), ...patch };
    state.jobs.set(id, j);
    return { ...j };
  }

  async listJobs(projectId: string, limit = 50) {
    return [...state.jobs.values()]
      .filter((j) => j.project_id === projectId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  async listAssets(projectId: string) {
    return [...this.assets.values()].filter((a) => a.project_id === projectId).sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async getAsset(id: string) {
    return this.assets.get(id) ?? null;
  }

  async createAsset(asset: NewAsset) {
    const a: ProjectAsset = { ...asset, id: randomUUID(), created_at: now() };
    this.assets.set(a.id, a);
    return a;
  }

  async updateAsset(id: string, patch: Partial<Pick<ProjectAsset, "kind" | "label">>) {
    const a = { ...must(this.assets.get(id), "asset"), ...patch };
    this.assets.set(id, a);
    return a;
  }

  async deleteAsset(id: string) {
    this.assets.delete(id);
  }

  async listAccountJobs(accountId: string, limit = 50) {
    return [...state.jobs.values()]
      .filter((j) => j.account_id === accountId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  async removeObjects(_paths: string[], _bucket: string) {
    /* memory mode: files in the temp dir are left for the OS to clean up */
  }

  async addLedgerEntry(entry: NewLedgerEntry) {
    state.ledger.push({ ...entry, id: randomUUID(), created_at: now() });
  }

  async monthlySpend(month: string) {
    return state.ledger.filter((l) => l.month === month).reduce((s, l) => s + l.amount_usd, 0);
  }

  async projectSpend(projectId: string) {
    return state.ledger.filter((l) => l.project_id === projectId).reduce((s, l) => s + l.amount_usd, 0);
  }

  async signUrls(paths: string[]) {
    const out: Record<string, string> = {};
    for (const p of paths.filter(Boolean)) out[p] = `/api/media/${p.split("/").map(encodeURIComponent).join("/")}`;
    return out;
  }

  // Memory mode keeps every bucket in one local folder served by /api/media.
  async createUploadUrl(path: string, _bucket?: string) {
    return { url: `/api/media/${path.split("/").map(encodeURIComponent).join("/")}`, method: "PUT" as const };
  }

  publicUrl(path: string, _bucket: string) {
    return `/api/media/${path.split("/").map(encodeURIComponent).join("/")}`;
  }
}
