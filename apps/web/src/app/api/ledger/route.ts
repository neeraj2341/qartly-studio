import { requireOwnedProject } from "@/lib/entitlements";
import { json, route } from "@/lib/http";
import { spendSnapshot } from "@/lib/services";

export const dynamic = "force-dynamic";

export const GET = route(async (req: Request) => {
  const projectId = new URL(req.url).searchParams.get("projectId") ?? undefined;
  if (projectId) await requireOwnedProject(projectId); // no-op with the paywall off
  return json(await spendSnapshot(projectId));
});
