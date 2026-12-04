import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { NextRequest } from "next/server";
import { POST as create, PUT as join } from "../app/api/events/route";
import { GET as open, PATCH as save, DELETE as remove } from "../app/api/events/[code]/route";
import { GET as download, POST as upload } from "../app/api/events/[code]/files/route";
import { GET as exportOrders } from "../app/api/events/[code]/export/route";
import { GET as cleanup } from "../app/api/cleanup/route";
import { calculateBill, makeLine } from "../lib/bill";
import { emptyOrder, eventSchema, type Snapshot } from "../lib/model";
import { parseMenu } from "../lib/menu-parser";
import { startTestBackend } from "./backend";

test("event workflow through API, Supabase-shaped transport, PostgreSQL and private file storage", async t => {
  const backend = await startTestBackend();
  t.after(() => backend.close());
  process.env.SUPABASE_URL = backend.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = backend.credential;
  process.env.EVENT_SESSION_SECRET = "test-session-key-for-workflow-only";
  process.env.CRON_SECRET = "test-cron-secret-for-workflow-only";
  const host = "https://meal.test";
  const path = "/api/events";
  const request = (endpoint: string, method = "GET", value?: unknown, cookie = "", headers: Record<string,string> = {}) =>
    new NextRequest(host + endpoint, {
      method, body: value === undefined ? undefined : typeof value === "string" ? value : JSON.stringify(value),
      headers: { host: "meal.test", cookie, origin: host, ...headers },
    });

  const created = await create(request(path, "POST", { name: "Team curry" }));
  assert.equal(created.status, 200, await created.clone().text());
  const { snapshot, password } = await created.json() as { snapshot: Snapshot; password: string };
  const cookieHeader = created.headers.get("set-cookie")!;
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /Secure/i);
  assert.match(cookieHeader, /SameSite=lax/i);
  const cookie = cookieHeader.split(";")[0];
  const code = snapshot.code;
  const eventPath = `${path}/${code}`;
  const context = { params: Promise.resolve({ code }) };
  assert.equal((await open(request(eventPath), context)).status, 401);
  assert.equal((await join(request(path, "PUT", { code, password: "wrong" }))).status, 401);
  assert.equal((await join(request(path, "PUT", { code, password }))).status, 200);
  assert.equal((await save(request(eventPath, "PATCH", { version: 0, state: snapshot.state }, cookie, { origin: "https://other.test" }), context)).status, 403);

  const second = await create(request(path, "POST", { name: "Second meal" }));
  assert.equal(second.status, 200);
  const other = (await second.json()).snapshot.code as string;
  assert.equal((await open(request(`${path}/${other}`, "GET", undefined, cookie), { params: Promise.resolve({ code: other }) })).status, 401);
  await backend.db.exec("set role anon");
  await assert.rejects(backend.db.query("select * from events"), /permission denied/);
  await backend.db.exec("reset role");

  const file = await upload(request(eventPath + "/files?sample=biplob", "POST", undefined, cookie), context);
  assert.equal(file.status, 201, await file.clone().text());
  const original = (await file.json()) as { id: string; name: string };
  assert.ok(backend.objects.has(`${code}/${original.id}`));
  const originalLink = await download(request(eventPath + "/files?id=" + original.id, "GET", undefined, cookie), context);
  assert.equal(originalLink.status, 307, await originalLink.clone().text());
  assert.match(originalLink.headers.get("location") ?? "", /token=test-link/);
  const badFile = await upload(request(eventPath + "/files?name=bad.pdf", "POST", "not a PDF", cookie), context);
  assert.equal(badFile.status, 400);

  const state = snapshot.state;
  const ids = [id(), id()];
  state.participants = ids.map((person, i) => ({ id: person, name: i ? "Bella" : "Adam", attending: "yes" }));
  const date = { id: id(), time: "2026-12-24T19:00:00.000Z" };
  state.dates.push(date);
  state.confirmedId = date.id;
  state.responses = ids.map(personId => ({ dateId: date.id, personId, value: "yes" }));
  const { items } = parseMenu("Mains\nCurry £12.00\n  Choice of side:\n  - Rice (included)\n  - Naan +£2.00");
  const drinks = parseMenu("Drinks\nMango Lassi £2.95").items;
  const menu = { id: id(), name: "Dinner menu", items, warnings: [], original };
  state.menus = [menu, { id: id(), name: "Drinks menu", items: drinks, warnings: [], original: null }];
  state.orders = [{ ...emptyOrder(ids[0]), complete: true, dietary: "Tell the kitchen about sesame", lines: [
    makeLine(items[0], menu.id, [items[0].groups[0].choices[1].id], 1, ""),
  ] }];
  state.expenses = [
    { id: id(), stage: "pre", name: "Shared poppadums", price: 395, quantity: 1, note: "", people: ids },
    { id: id(), stage: "night", name: "Drink", price: 550, quantity: 1, note: "", people: [ids[1]] },
  ];
  state.details.serviceBps = 1250;
  state.payments = [{ id: id(), personId: ids[0], amount: 300, note: "Private deposit", date: "2026-12-04T19:00:00Z" }];
  const saved = await save(request(eventPath, "PATCH", { version: 0, state }, cookie), context);
  assert.equal(saved.status, 200, await saved.clone().text());
  const next = await saved.json() as Snapshot;
  assert.equal(next.version, 1);
  assert.equal(eventSchema.safeParse(next.state).success, true);
  assert.equal(next.state.menus.length, 2);
  assert.equal(next.state.menus[0].original?.id, original.id);
  assert.equal(next.state.orders[0].lines[0].choices[0].name, "Naan");
  assert.equal(calculateBill(next.state).total, 2638);
  const stale = await save(request(eventPath, "PATCH", { version: 0, state }, cookie), context);
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).latest.version, 1);

  const edited = structuredClone(next.state);
  edited.menus[0].items[0].price = 1500;
  const revision = await save(request(eventPath, "PATCH", { version: 1, state: edited }, cookie), context);
  assert.equal(revision.status, 200);
  const after = (await revision.json() as Snapshot).state;
  assert.equal(after.orders[0].lines[0].price, 1200);
  const text = await exportOrders(request(eventPath + "/export?format=txt", "GET", undefined, cookie), context);
  assert.equal(text.status, 200);
  const contents = await text.text();
  assert.match(contents, /Curry|sesame/);
  assert.doesNotMatch(contents, /Private deposit|\bDrink\b/);
  const pdf = await exportOrders(request(eventPath + "/export?format=pdf", "GET", undefined, cookie), context);
  assert.equal(pdf.status, 200, await pdf.clone().text());
  assert.equal((await pdf.text()).slice(0, 4), "%PDF");

  assert.equal((await remove(request(eventPath, "DELETE", { confirm: true, password: "wrong" }, cookie), context)).status, 403);
  assert.equal((await remove(request(eventPath, "DELETE", { confirm: false, password }, cookie), context)).status, 400);
  assert.equal((await remove(request(eventPath, "DELETE", { confirm: true, password }, cookie), context)).status, 200);
  assert.equal((await open(request(eventPath, "GET", undefined, cookie), context)).status, 404);
  await backend.db.query("update menu_files set created_at=now()-interval '3 minutes' where event_code=$1", [code]);
  await backend.db.query("update events set last_activity_at=now()-interval '6 months 1 day' where code=$1", [other]);
  assert.equal((await cleanup(request("/api/cleanup"))).status, 401);
  const cleaned = await cleanup(request("/api/cleanup", "GET", undefined, "", { authorization: "Bearer " + process.env.CRON_SECRET }));
  assert.equal(cleaned.status, 200, await cleaned.clone().text());
  assert.deepEqual(await cleaned.json(), { removed: 2, failures: 0 });
  assert.equal(backend.objects.size, 0);
  assert.deepEqual((await backend.db.query("select code from events")).rows, []);
  assert.deepEqual((await backend.db.query("select * from expense_allocations")).rows, []);
});
