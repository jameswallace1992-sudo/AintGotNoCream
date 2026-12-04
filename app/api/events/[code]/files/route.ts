import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { codeSchema } from "@/lib/model";
import { bucketName, fileType, maxFileSize } from "@/lib/files";
import { authorise, boundedBody, database, handle, HttpError, json, rateLimit, sameOrigin } from "@/lib/server";

type Context = { params: Promise<{ code: string }> };
const fixture = "Biplob_TakeawayMenu_Oct26.pdf";
export const maxDuration = 60;

export async function POST(request: NextRequest, { params }: Context) {
  return handle(async () => {
    sameOrigin(request);
    const code = codeSchema.parse((await params).code);
    await authorise(request, code);
    await rateLimit(request, "menu-upload", 20, 3600, code);
    const biplob = request.nextUrl.searchParams.get("sample") === "biplob";
    const name = biplob ? fixture : (request.nextUrl.searchParams.get("name") ?? "").replace(/[\x00-\x1F/\\]/g, "_").slice(0, 255);
    const bytes = biplob ? await readFile(path.join(process.cwd(), "fixtures", fixture)) : await boundedBody(request, maxFileSize);
    const contentType = fileType(bytes, name);
    if (!contentType) throw new HttpError(400, "Choose a valid PDF, JPG, PNG or UTF-8 text file.");
    const id = randomUUID();
    const store = database();
    const { data: reserved, error: reservationError } = await store.rpc("reserve_menu_file", { event_key: code, file_id: id, file_name: name });
    if (reservationError) throw reservationError;
    if (!reserved) throw new HttpError(409, "The event is unavailable or has reached its menu file limit.");
    const { error } = await store.storage.from(bucketName).upload(`${code}/${id}`, bytes, { contentType, upsert: false });
    if (error) throw error;
    return json({ id, name }, 201);
  });
}

export async function GET(request: NextRequest, { params }: Context) {
  return handle(async () => {
    const code = codeSchema.parse((await params).code);
    await authorise(request, code);
    const id = z.uuid().parse(request.nextUrl.searchParams.get("id"));
    const store = database();
    const { data: file, error } = await store.from("menu_files").select("name").eq("event_code", code).eq("id", id).eq("removing", false).maybeSingle();
    if (error) throw error;
    if (!file) throw new HttpError(404, "This menu file is unavailable.");
    if (request.nextUrl.searchParams.has("extract")) {
      const { data: blob, error: downloadError } = await store.storage.from(bucketName).download(`${code}/${id}`);
      if (downloadError) throw downloadError;
      return new Response(blob, { headers: { "Cache-Control": "private, no-store", "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff" } });
    }
    const { data, error: signError } = await store.storage.from(bucketName).createSignedUrl(`${code}/${id}`, 60, { download: file.name });
    if (signError) throw signError;
    return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  });
}
