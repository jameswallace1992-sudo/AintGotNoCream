import { createClient } from "@supabase/supabase-js";
import { createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { cookieName, sessionSeconds, sessionToken, validSession } from "./auth";
import type { EventState, Snapshot } from "./model";

type EventRow = {
  code: string; password_hash: string; details: EventState["details"]; revision: number;
  confirmed_id: string | null; last_activity_at: string; deleting_at: string | null;
};
type MenuFileRow = { event_code: string; id: string; name: string; created_at: string; removing: boolean };
type Table<Row, Insert> = { Row: Row; Insert: Insert; Update: Partial<Row>; Relationships: [] };
type Database = {
  public: {
    Tables: {
      events: Table<EventRow, Pick<EventRow, "code" | "password_hash" | "details">>;
      menu_files: Table<MenuFileRow, Pick<MenuFileRow, "event_code" | "id" | "name">>;
    };
    Views: Record<never, never>;
    Functions: {
      event_snapshot: { Args: { event_key: string }; Returns: Snapshot | null };
      save_event: { Args: { event_key: string; expected: number; body: EventState }; Returns: Snapshot | null };
      take_rate_limit: { Args: { bucket: string; maximum: number; seconds: number }; Returns: boolean };
      reserve_menu_file: { Args: { event_key: string; file_id: string; file_name: string }; Returns: boolean };
      expire_events: { Args: never; Returns: { code: string }[] };
      claim_unused_menu_files: { Args: never; Returns: { event_code: string; id: string }[] };
    };
  };
};

let client: ReturnType<typeof createClient<Database>> | undefined;
export function database() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new HttpError(503, "The database is unavailable. Please try again after setup.");
  client = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export function secret() {
  const value = process.env.EVENT_SESSION_SECRET;
  if (!value || value.length < 32) throw new HttpError(503, "Event access is unavailable. Please try again after setup.");
  return value;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const json = (value: unknown, status = 200) => NextResponse.json(value, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function handle(run: () => Promise<Response>) {
  try { return await run(); }
  catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    if (error instanceof ZodError) return json({ error: error.issues[0]?.message ?? "Check the information you entered." }, 400);
    console.error("Meal planner request failed", error instanceof Error ? error.name : "Database or storage error");
    return json({ error: "Something went wrong while saving or loading. Please try again." }, 500);
  }
}

export function sameOrigin(request: NextRequest) {
  const fetchSite = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host;
  if (fetchSite === "cross-site" || (origin && new URL(origin).host !== host)) throw new HttpError(403, "Open the app directly to make changes.");
}

export async function boundedBody(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit) throw new HttpError(413, "This upload or change is too large.");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "The request was empty.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError(413, "This upload or change is too large.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

export async function input(request: Request, limit = 2_000_000): Promise<unknown> {
  const buffer = await boundedBody(request, limit);
  try { return JSON.parse(buffer.toString("utf8")); }
  catch { throw new HttpError(400, "The request could not be read."); }
}

export async function rateLimit(request: NextRequest, action: string, maximum: number, seconds: number, scope?: string) {
  const ip = request.headers.get("x-vercel-forwarded-for") ?? request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "local";
  const key = createHmac("sha256", secret()).update(`${action}:${scope ?? ip.trim()}`).digest("hex");
  const { data, error } = await database().rpc("take_rate_limit", { bucket: key, maximum, seconds });
  if (error) throw error;
  if (!data) throw new HttpError(429, "Too many attempts. Please try again in a few minutes.");
}

export async function passwordRow(code: string) {
  const { data, error } = await database().from("events").select("password_hash").eq("code", code).is("deleting_at", null).maybeSingle();
  if (error) throw error;
  return data?.password_hash;
}

export async function authorise(request: NextRequest, code: string) {
  const token = request.cookies.get(cookieName(code))?.value;
  if (!token) throw new HttpError(401, "Enter the event code and password to continue.");
  const hash = await passwordRow(code);
  if (!hash) throw new HttpError(404, "This event has expired or been deleted.");
  if (!validSession(token, code, hash, secret())) throw new HttpError(401, "Your event session expired. Join again to continue.");
  return hash;
}

export async function snapshot(code: string) {
  const { data, error } = await database().rpc("event_snapshot", { event_key: code });
  if (error) throw error;
  if (!data) throw new HttpError(404, "This event has expired or been deleted.");
  return data;
}

export function writeCookie(request: NextRequest, response: NextResponse, code: string, value: string, maxAge = sessionSeconds) {
  response.cookies.set(cookieName(code), value, {
    path: "/api", httpOnly: true, sameSite: "lax",
    secure: process.env.VERCEL === "1" || request.nextUrl.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https",
    maxAge,
  });
  return response;
}

export function authenticated(request: NextRequest, code: string, hash: string, value: unknown) {
  return writeCookie(request, json(value), code, sessionToken(code, hash, secret()));
}
