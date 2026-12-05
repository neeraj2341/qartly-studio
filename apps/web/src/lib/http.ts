import { NextResponse } from "next/server";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

/** Wraps a route handler with uniform JSON error responses. */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      const e = err as Error & { status?: number; details?: unknown };
      const status = e instanceof HttpError ? e.status : typeof e.status === "number" ? e.status : 500;
      if (status >= 500) console.error("[qartly api]", e);
      return json({ error: e.message || "Internal error", details: e instanceof HttpError ? e.details : undefined }, status);
    }
  };
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
}

export function requireString(v: unknown, name: string): string {
  if (typeof v !== "string" || !v.trim()) throw new HttpError(400, `"${name}" is required`);
  return v;
}

export function oneOf<T extends string | number>(v: unknown, allowed: readonly T[], name: string): T {
  if (!allowed.includes(v as T)) throw new HttpError(400, `"${name}" must be one of: ${allowed.join(", ")}`);
  return v as T;
}
