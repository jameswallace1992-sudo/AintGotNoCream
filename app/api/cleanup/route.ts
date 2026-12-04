import { NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth";
import { bucketName } from "@/lib/files";
import { database, handle, HttpError, json } from "@/lib/server";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return handle(async () => {
    const secret = process.env.CRON_SECRET;
    if (!secret || secret.length < 32 || !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
      throw new HttpError(401, "Unauthorised.");
    }
    const store = database();
    const { data: codes, error } = await store.rpc("expire_events");
    if (error) throw error;
    let removed = 0;
    let failures = 0;
    for (const { code } of codes as { code: string }[]) {
      try {
        const { data: files, error: lookupError } = await store.from("menu_files").select("id,created_at").eq("event_code", code);
        if (lookupError) throw lookupError;
        if (files.some(file => Date.parse(file.created_at) > Date.now() - 120_000)) continue;
        if (files.length) {
          const { error: storageError } = await store.storage.from(bucketName).remove(files.map(file => `${code}/${file.id}`));
          if (storageError) throw storageError;
        }
        const { error: deletionError } = await store.from("events").delete().eq("code", code).not("deleting_at", "is", null);
        if (deletionError) throw deletionError;
        removed++;
      } catch { failures++; }
    }
    const { data: unused, error: claimError } = await store.rpc("claim_unused_menu_files");
    if (claimError) throw claimError;
    for (const file of unused as { event_code: string; id: string }[]) {
      const { error: storageError } = await store.storage.from(bucketName).remove([`${file.event_code}/${file.id}`]);
      if (storageError) { failures++; continue; }
      const { error: fileError } = await store.from("menu_files").delete().eq("event_code", file.event_code).eq("id", file.id);
      if (fileError) failures++;
    }
    return json({ removed, failures }, failures ? 500 : 200);
  });
}
