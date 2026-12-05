import "server-only";
import { MemoryRepo } from "./memory-repo";
import type { Repo } from "./repo";
import { SupabaseRepo } from "./supabase-repo";

let repo: Repo | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function getRepo(): Repo {
  if (repo) return repo;
  if (isSupabaseConfigured()) {
    repo = new SupabaseRepo(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  } else {
    if (process.env.NODE_ENV === "production" && process.env.QARTLY_ALLOW_MEMORY_STORE !== "1") {
      throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in production.");
    }
    repo = new MemoryRepo();
  }
  return repo;
}

export type { Repo } from "./repo";
export * from "./repo";
