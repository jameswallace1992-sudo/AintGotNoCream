import { NextRequest } from "next/server";
import { checkPassword, hashPassword, newCode, newPassword } from "@/lib/auth";
import { createSchema, credentialsSchema, emptyEvent } from "@/lib/model";
import { authenticated, database, handle, HttpError, input, passwordRow, rateLimit, sameOrigin, snapshot } from "@/lib/server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  return handle(async () => {
    sameOrigin(request);
    await rateLimit(request, "create", 10, 3600);
    const { name } = createSchema.parse(await input(request, 4096));
    const password = newPassword();
    const passwordHash = hashPassword(password);
    const { details } = emptyEvent(name);
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = newCode();
      const { error } = await database().from("events").insert({ code, password_hash: passwordHash, details });
      if (error?.code === "23505") continue;
      if (error) throw error;
      return authenticated(request, code, passwordHash, { snapshot: await snapshot(code), password });
    }
    throw new HttpError(503, "An event code could not be generated. Try again.");
  });
}

export async function PUT(request: NextRequest) {
  return handle(async () => {
    sameOrigin(request);
    const { code, password } = credentialsSchema.parse(await input(request, 4096));
    await rateLimit(request, "join", 20, 900);
    await rateLimit(request, "join-code", 40, 900, code);
    const hash = await passwordRow(code);
    if (!hash || !checkPassword(password, hash)) {
      if (!hash) checkPassword(password);
      throw new HttpError(401, "That event code or password is incorrect, or the event has expired.");
    }
    return authenticated(request, code, hash, await snapshot(code));
  });
}
