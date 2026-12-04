import { spawn } from "node:child_process";
import { startTestBackend } from "./backend";

async function preview() {
  const backend = await startTestBackend();
  const port = process.argv[2] ?? "3000";
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", port], {
    stdio: "inherit",
    env: {
      ...process.env, SUPABASE_URL: backend.url, SUPABASE_SERVICE_ROLE_KEY: backend.credential,
      EVENT_SESSION_SECRET: "local-preview-key-for-test-events-only", CRON_SECRET: "",
    },
  });
  process.on("SIGINT", () => web.kill());
  process.on("SIGTERM", () => web.kill());
  web.once("close", code => { void backend.close().then(() => { process.exitCode = code ?? 0; }); });
}

void preview().catch(error => { console.error(error); process.exitCode = 1; });
