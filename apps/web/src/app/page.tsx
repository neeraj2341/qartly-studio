import { CreditMeter } from "@/components/CreditMeter";
import { NewProjectForm } from "@/components/NewProjectForm";
import { ProjectList } from "@/components/ProjectList";
import { getRepo, isSupabaseConfigured } from "@/lib/db";
import { isModalConfigured } from "@/lib/modal";
import { spendSnapshot } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const [projects, spend] = await Promise.all([getRepo().listProjects(), spendSnapshot()]);
  const warnings = [
    !isSupabaseConfigured() && "Supabase is not configured — using a temporary in-memory store (data resets on restart; GPU renders disabled).",
    !isModalConfigured() && "Modal is not configured — set MODAL_SUBMIT_URL and MODAL_DISPATCH_TOKEN to render.",
    process.env.SHOW_GEMINI_WARNING === "true" && !process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY && "GEMINI_API_KEY is not set — beat planning uses the offline sentence splitter.",
  ].filter(Boolean) as string[];

  return (
    <main className="mx-auto max-w-[1800px] space-y-6 p-4 lg:p-6">
      {warnings.length > 0 && (
        <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          {warnings.map((w) => (
            <p key={w}>⚠ {w}</p>
          ))}
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
        <section className="space-y-4">
          <CreditMeter spend={spend} />
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold">Projects</h1>
            <span className="text-xs text-ink-400">{projects.length} total</span>
          </div>
          <ProjectList projects={projects} />
        </section>
        <aside className="lg:sticky lg:top-20 lg:self-start">
          <NewProjectForm />
        </aside>
      </div>
    </main>
  );
}
