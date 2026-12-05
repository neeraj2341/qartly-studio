import { timingSafeEqual } from "node:crypto";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { handleModalWebhook, type ModalWebhookBody } from "@/lib/services";

export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  const secret = process.env.MODAL_WEBHOOK_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Modal workers report start / completion with actual GPU seconds and USD cost. */
export const POST = route(async (req: Request) => {
  if (!authorized(req)) throw new HttpError(401, "Unauthorized");
  const body = await readJson<ModalWebhookBody>(req);
  requireString(body.job_id, "job_id");
  if (!["started", "succeeded", "failed"].includes(body.status)) throw new HttpError(400, "Invalid status");
  return json(await handleModalWebhook(body));
});
