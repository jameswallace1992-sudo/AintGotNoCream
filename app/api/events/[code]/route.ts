import { NextRequest } from "next/server";
import { z } from "zod";
import { checkPassword } from "@/lib/auth";
import { codeSchema, eventSchema } from "@/lib/model";
import { authorise, database, handle, HttpError, input, json, rateLimit, sameOrigin, snapshot, writeCookie } from "@/lib/server";

type Context = { params: Promise<{ code: string }> };
const identify = async (context: Context) => codeSchema.parse((await context.params).code);

export async function GET(request: NextRequest, context: Context) {
  return handle(async () => {
    const code = await identify(context);
    await authorise(request, code);
    return json(await snapshot(code));
  });
}

export async function PATCH(request: NextRequest, context: Context) {
  return handle(async () => {
    sameOrigin(request);
    const code = await identify(context);
    await authorise(request, code);
    const { version, state } = z.object({ version: z.int().min(0), state: eventSchema }).parse(await input(request));
    const { data, error } = await database().rpc("save_event", { event_key: code, expected: version, body: state });
    if (error?.code === "23503") throw new HttpError(409, "A source menu file has changed. Refresh and try again.");
    if (error) throw error;
    if (!data) {
      const latest = await snapshot(code);
      return json({ error: "Someone changed this event while you were editing. The latest changes are loaded. Review them and try again.", latest }, 409);
    }
    return json(data);
  });
}

export async function DELETE(request: NextRequest, context: Context) {
  return handle(async () => {
    sameOrigin(request);
    const code = await identify(context);
    const hash = await authorise(request, code);
    const { password } = z.object({ confirm: z.literal(true), password: z.string().min(1).max(128) }).parse(await input(request, 4096));
    await rateLimit(request, "delete", 8, 900, code);
    if (!checkPassword(password, hash)) throw new HttpError(403, "The event password is incorrect.");
    const { error } = await database().from("events").update({ deleting_at: new Date().toISOString() }).eq("code", code).is("deleting_at", null);
    if (error) throw error;
    return writeCookie(request, json({ deleted: true }), code, "", 0);
  });
}
