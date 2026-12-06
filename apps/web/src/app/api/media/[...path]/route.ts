// Local media store for memory mode only (no Supabase configured). Disabled otherwise.
import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, normalize, sep } from "node:path";
import { Readable } from "node:stream";
import { isSupabaseConfigured } from "@/lib/db";
import { HttpError, json, route } from "@/lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };

const ROOT = join(tmpdir(), "qartly-media");
const MIME: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", srt: "text/plain; charset=utf-8" };

async function resolvePath(ctx: Ctx): Promise<string> {
  if (isSupabaseConfigured()) throw new HttpError(404, "Not found");
  const { path } = await ctx.params;
  const rel = normalize(path.map(decodeURIComponent).join(sep));
  if (rel.startsWith("..") || rel.includes(`..${sep}`) || !rel.startsWith("projects")) throw new HttpError(400, "Bad path");
  return join(ROOT, rel);
}

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const file = await resolvePath(ctx);
  const info = await stat(file).catch(() => null);
  if (!info) throw new HttpError(404, "Not found");
  const ext = file.split(".").pop()?.toLowerCase() ?? "";
  const body = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new Response(body, { headers: { "content-type": MIME[ext] ?? "application/octet-stream", "content-length": String(info.size) } });
});

export const PUT = route(async (req: Request, ctx: Ctx) => {
  const file = await resolvePath(ctx);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await req.arrayBuffer()));
  return json({ ok: true });
});
