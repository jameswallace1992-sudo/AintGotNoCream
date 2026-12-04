import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { PGlite } from "@electric-sql/pglite";

export async function testDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema storage;
    create table storage.buckets(
      id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
    );
  `);
  await db.exec(await readFile("supabase/migrations/202612040001_events.sql", "utf8"));
  return db;
}

// Test transport for Supabase client calls. SQL is executed by PostgreSQL in PGlite.
export async function startTestBackend() {
  const db = await testDatabase();
  const objects = new Map<string, Buffer>();
  const credential = "local-test-service-role";
  async function body(request: IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  function json(response: ServerResponse, value: unknown, status = 200) {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
  }
  const server = createServer((request, response) => {
    void (async () => {
      if (request.headers.apikey !== credential) { json(response, { message: "Test token missing" }, 401); return; }
      const url = new URL(request.url ?? "/", "http://localhost");
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts[0] === "rest" && parts[2] === "rpc" && request.method === "POST") {
        const rpc = parts[3];
        const data = JSON.parse((await body(request)).toString());
        const functions = {
          event_snapshot: ["event_key"], save_event: ["event_key", "expected", "body"],
          take_rate_limit: ["bucket", "maximum", "seconds"], reserve_menu_file: ["event_key", "file_id", "file_name"],
          expire_events: [], claim_unused_menu_files: [],
        } as const;
        const args = functions[rpc as keyof typeof functions];
        if (!args) throw new Error("Unknown RPC");
        const values = args.map(key => key === "body" ? JSON.stringify(data[key]) : data[key]);
        const call = `${rpc}(${values.map((_, i) => `$${i + 1}`).join(",")})`;
        const collection = rpc === "expire_events" || rpc === "claim_unused_menu_files";
        const result = await db.query<{ value: unknown }>(collection ? `select * from ${call}` : `select ${call} as value`, values);
        return json(response, collection ? result.rows : result.rows[0]?.value);
      }
      if (parts[0] === "rest" && ["events", "menu_files"].includes(parts[2])) {
        const table = parts[2];
        const allowed = new Set(["code", "event_code", "id", "name", "created_at", "password_hash", "deleting_at", "removing", "details"]);
        const params: unknown[] = [];
        const where: string[] = [];
        for (const [column, value] of url.searchParams) {
          if (column === "select") continue;
          if (!allowed.has(column)) throw new Error("Unknown filter");
          if (value === "is.null") where.push(`${column} is null`);
          else if (value === "not.is.null") where.push(`${column} is not null`);
          else if (value.startsWith("eq.")) where.push(`${column}=$${params.push(column === "removing" ? value === "eq.true" : value.slice(3))}`);
          else throw new Error("Unknown filter");
        }
        const predicate = where.length ? " where " + where.join(" and ") : "";
        if (request.method === "GET") {
          const columns = (url.searchParams.get("select") ?? "").split(",");
          if (!columns.every(column => allowed.has(column))) throw new Error("Unknown column");
          const result = await db.query(`select ${columns.join(",")} from ${table}${predicate}`, params);
          return json(response, result.rows);
        }
        if (request.method === "POST" || request.method === "PATCH") {
          const data = JSON.parse((await body(request)).toString());
          const columns = Object.keys(data);
          if (!columns.every(column => allowed.has(column))) throw new Error("Unknown column");
          const slots = columns.map(column => `$${params.push(column === "details" ? JSON.stringify(data[column]) : data[column])}`);
          await db.query(request.method === "POST" ? `insert into ${table} (${columns.join(",")}) values (${slots.join(",")})` :
            `update ${table} set ${columns.map((column, i) => `${column}=${slots[i]}`).join(",")}${predicate}`, params);
          response.writeHead(request.method === "POST" ? 201 : 204);
          return response.end();
        }
        if (request.method === "DELETE") {
          await db.query(`delete from ${table}${predicate}`, params);
          response.writeHead(204);
          return response.end();
        }
      }
      if (parts[0] === "storage" && parts[2] === "object") {
        const key = parts.slice(4).join("/");
        if (parts[3] === "sign" && request.method === "POST") {
          if (!objects.has(parts.slice(5).join("/"))) return json(response, { message: "File missing" }, 404);
          return json(response, { signedURL: `/object/sign/${parts.slice(4).join("/")}?token=test-link` });
        }
        if (request.method === "POST") {
          objects.set(key, await body(request));
          return json(response, { Key: key, Id: crypto.randomUUID() });
        }
        if (request.method === "GET") {
          const content = objects.get(key);
          if (!content) return json(response, { message: "File missing" }, 404);
          response.writeHead(200, { "Content-Type": "application/pdf" });
          return response.end(content);
        }
        if (request.method === "DELETE") {
          const { prefixes } = JSON.parse((await body(request)).toString());
          prefixes.forEach((name: string) => objects.delete(name));
          return json(response, prefixes.map((name: string) => ({ name })));
        }
      }
      json(response, { message: "Unsupported test request" }, 404);
    })().catch((error: { code?: string; message: string }) => {
      console.error("Test backend:", error.message);
      json(response, { code: error.code ?? "test-error", message: error.message }, 400);
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const listener = server.address();
  if (!listener || typeof listener === "string") throw new Error("Test server could not start");
  return {
    db, objects, credential, url: `http://127.0.0.1:${listener.port}`,
    async close() { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await db.close(); },
  };
}
