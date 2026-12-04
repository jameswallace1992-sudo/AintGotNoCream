import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID as id } from "node:crypto";
import { checkPassword, hashPassword, newCode, newPassword, sessionSeconds, sessionToken, validSession } from "../lib/auth";
import { allocate, calculateBill, lineTotal, makeLine, needsReview, pence, rankDates } from "../lib/bill";
import { asPdf, asExcel } from "../lib/export-files";
import { asText, financialExport, restaurantExport } from "../lib/exports";
import { parseMenu, readingOrder } from "../lib/menu-parser";
import { codeSchema, emptyEvent, emptyOrder, eventSchema, menuItemSchema } from "../lib/model";
import { fileType } from "../lib/files";

test("extracts categories from text and retains unknown and ambiguous dish prices", () => {
  const standard = parseMenu("Starters\nSoup £6.50\nMains\nPie 12.95\nDesserts\nBrownie £6.25\n02. Cheesecake\nCake £6.25 / £8.00");
  assert.deepEqual(standard.items.map(i => [i.category, i.price]), [
    ["Starters", 650], ["Mains", 1295], ["Desserts", 625], ["Desserts", null], ["Desserts", null],
  ]);
  for (const [heading, item] of [["Tapas", "Patatas bravas"], ["Drinks", "Pint"], ["Desserts", "Ice cream"], ["Sunday roasts", "Roast chicken"]]) {
    assert.equal(parseMenu(`${heading}:\n${item} £5.25`).items[0].category, heading);
  }
});

test("reads aligned multi-column menu text in column order", () => {
  const left = ["Starters", "Soup £6.00", "Bread £3.00", "Salad £5.00", "Bhaji £4.00", "Pâté £7.00"];
  const right = ["Drinks", "Cider £4.50", "Juice £2.00", "Water £1.25", "Beer £5.40", "Wine £6.00"];
  const fragments = [left, right].flatMap((column, c) => column.map((text, row) => ({
    text, x: c === 0 ? 40 : 318, y: 700 - row * 17, width: text.length * 5, height: 10,
  })));
  const parsed = parseMenu(readingOrder(fragments, 600));
  assert.equal(parsed.items.length, 10);
  assert.equal(parsed.items[5].category, "Drinks");
  assert.equal(parsed.items[5].name, "Cider");
});

test("validates the original Biplob menu and its shared price tables and choices", async () => {
  const file = await readFile("fixtures/Biplob_TakeawayMenu_Oct26.pdf");
  assert.equal(fileType(file, "Biplob.pdf"), "application/pdf");
  assert.equal(fileType(file, "Biplob.png"), null);
  const items = menuItemSchema.array().parse(JSON.parse(await readFile("fixtures/biplob-menu.json", "utf8")));
  assert.equal(items.length, 95);
  assert.equal(items.find(i => i.name === "Biplob Supreme")?.price, 1495);
  const biryani = items.find(i => i.name === "Biryani")!;
  const prawn = biryani.groups[0].choices.find(c => c.name === "King Prawn")!;
  assert.equal(lineTotal(makeLine(biryani, id(), [prawn.id, biryani.groups[1].choices[0].id], 1, "")), 2195);
  assert.equal(items.find(i => i.name === "Butter Chicken")?.price, null);
  assert.equal(items.find(i => i.name === "Murgi Jhul")?.available, false);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loading = getDocument({ data: new Uint8Array(file), useSystemFonts: false });
  const pdf = await loading.promise;
  assert.equal(pdf.numPages, 2);
  const page = await pdf.getPage(1);
  const content = await page.getTextContent();
  const text = readingOrder(content.items.flatMap(item => "str" in item ? [{
    text: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: item.height,
  }] : []), page.getViewport({ scale: 1 }).width);
  assert.match(text, /Mixed Platter/);
  assert.match(text, /Biplob Supreme/);
  await loading.destroy();
});

test("recognises a rasterised menu with bundled offline OCR data", async () => {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { createWorker } = await import("tesseract.js");
  const { resolve } = await import("node:path");
  const canvas = createCanvas(750, 220);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white"; ctx.fillRect(0, 0, 750, 220);
  ctx.fillStyle = "black"; ctx.font = "36px sans-serif";
  ctx.fillText("DRINKS:", 45, 55);
  ctx.fillText("Mango Lassi £4.95", 45, 120);
  ctx.fillText("Ginger Beer £3.50", 45, 180);
  const worker = await createWorker("eng", 1, {
    langPath: resolve("node_modules/@tesseract.js-data/eng/4.0.0_best_int"), cacheMethod: "none",
  });
  try {
    const { data } = await worker.recognize(canvas.toBuffer("image/png"));
    const parsed = parseMenu(data.text);
    assert.equal(parsed.items.find(item => item.name === "Mango Lassi")?.price, 495);
    assert.equal(parsed.items.find(item => item.name === "Ginger Beer")?.price, 350);
  } finally { await worker.terminate(); }
});

test("steak options and fixed-price meals charge the base price once with selected supplements", () => {
  const steak = parseMenu("Steaks\n8oz Sirloin Steak £24.95\n  Cooking preference:\n  - Rare\n  - Medium\n  Choice of side:\n  - Chips (included)\n  - Salad (included)\n  Optional sauce:\n  - Peppercorn +£2.50").items[0];
  const picks = steak.groups.map(group => group.choices[0].id);
  assert.throws(() => makeLine(steak, id(), [], 1, ""));
  assert.equal(lineTotal(makeLine(steak, id(), picks, 1, "")), 2745);
  const set = parseMenu("Set menus:\nTwo courses £25\n  Starter:\n  - Soup (included)\n  Main:\n  - Steak supplement £4.50\nThree courses £30\n  Starter:\n  - Soup (included)\n  Main:\n  - Pie (included)\n  Dessert:\n  - Tart (included)").items;
  assert.equal(lineTotal(makeLine(set[0], id(), set[0].groups.map(group => group.choices[0].id), 2, "")), 5900);
  assert.equal(lineTotal(makeLine(set[1], id(), set[1].groups.map(group => group.choices[0].id), 1, "")), 3000);
  assert.equal(parseMenu("Two courses £25").items[0].available, false);
});

test("integer allocations reconcile individual and shared expenses, payments and proportional service", () => {
  assert.deepEqual([...allocate(1000, [{ id: "a", weight: 1 }, { id: "b", weight: 1 }, { id: "c", weight: 1 }]).values()], [334, 333, 333]);
  const state = emptyEvent("Team dinner");
  state.participants = ["Ann", "Bee", "Kay", "Lee"].map((name, i) => ({ id: id(), name, attending: i > 1 ? "no" : "yes" }));
  const [a, b, c, d] = state.participants.map(p => p.id);
  const dish = parseMenu("Snacks:\nMushrooms £3.95").items[0];
  const menuId = id();
  const line = makeLine(dish, menuId, [], 2, "");
  state.menus = [{ id: menuId, name: "Menu", original: null, warnings: [], items: [dish] }];
  state.orders = [{ ...emptyOrder(a), lines: [line] }, { ...emptyOrder(c), lines: [line] }, { ...emptyOrder(d), lines: [line] }];
  state.expenses = [
    { id: id(), stage: "pre", name: "Wine", price: 1000, quantity: 1, note: "", people: [a, b, c] },
    { id: id(), stage: "night", name: "Chips", price: 119, quantity: 2, note: "", people: [b] },
  ];
  state.details.serviceBps = 1250;
  state.payments = [{ id: id(), personId: a, amount: 500, date: new Date().toISOString(), note: "Deposit" }];
  const bill = calculateBill(state);
  assert.equal(bill.pre, 1790);
  assert.equal(bill.night, 238);
  assert.equal(bill.service, 254);
  assert.equal(bill.due, 1782);
  assert.equal(bill.rows[3].total, 0);
  for (const key of ["pre", "night", "subtotal", "service", "total", "paid", "due"] as const) {
    assert.equal(bill.rows.reduce((sum, row) => sum + row[key], 0), bill[key]);
  }
  state.payments.push({ id: id(), personId: a, amount: bill.rows[0].due, date: new Date().toISOString(), note: "Balance" });
  assert.equal(calculateBill(state).rows[0].due, 0);
  state.expenses.push({ id: id(), stage: "night", name: "Extra drink", price: 300, quantity: 1, note: "", people: [a] });
  assert.ok(calculateBill(state).rows[0].due > 300);
  assert.equal(needsReview(line, state), false);
  dish.price = 411;
  assert.equal(needsReview(line, state), true);
  assert.equal(lineTotal(line), 790);
  assert.equal(pence("  £0.9 "), 90);
  assert.equal(pence("0.001"), null);
  assert.equal(eventSchema.safeParse(state).success, true);
});

test("ranks dates by definite and unsure responses, with ties and unanswered votes", () => {
  const state = emptyEvent("Dinner");
  state.participants = ["A", "B", "C"].map(name => ({ id: id(), name, attending: "pending" }));
  state.dates = [1, 2, 3].map(day => ({ id: id(), time: `2026-12-0${day}T19:00:00Z` }));
  state.responses = state.dates.flatMap((date, index) => [
    { dateId: date.id, personId: state.participants[0].id, value: "yes" },
    ...(index ? [{ dateId: date.id, personId: state.participants[1].id, value: "maybe" as const }] : []),
  ]);
  assert.deepEqual(rankDates(state).map(row => [row.recommended, row.outstanding]), [[true, 1], [true, 1], [false, 2]]);
});

test("passwords are salted and event sessions are signed, isolated and time limited", () => {
  const a = newCode();
  const b = newCode();
  const password = newPassword();
  assert.ok(codeSchema.safeParse(a).success);
  assert.ok(password.length >= 20);
  const hash = hashPassword(password);
  assert.notEqual(hashPassword(password), hash);
  assert.equal(checkPassword(password, hash), true);
  assert.equal(checkPassword("incorrect", hash), false);
  const token = sessionToken(a, hash, "secret-a", 0);
  assert.equal(validSession(token, a, hash, "secret-a", 1000), true);
  assert.equal(validSession(token, b, hash, "secret-a", 1000), false);
  assert.equal(validSession(token, a, hash, "secret-b", 1000), false);
  assert.equal(validSession(token, a, hash, "secret-a", sessionSeconds * 1000), false);
});

test("generates restaurant-only text and real PDF and Excel downloads", async () => {
  const state = emptyEvent("Christmas curry");
  const person = { id: id(), name: "Élodie", attending: "yes" as const };
  const excluded = { id: id(), name: "Absent guest", attending: "no" as const };
  state.participants = [person, excluded];
  state.orders = [{ ...emptyOrder(person.id), dietary: "Sesame allergy", lines: [
    makeLine(parseMenu("Mains\nCurry £7.50").items[0], id(), [], 2, "Mild"),
  ] }];
  state.payments = [{ id: id(), personId: person.id, amount: 350, note: "Private deposit", date: new Date().toISOString() }];
  const order = restaurantExport(state);
  const text = asText(order);
  assert.match(text, /Élodie|Curry/);
  assert.match(text, /Sesame allergy/);
  assert.doesNotMatch(text, /Private deposit|Absent guest|7.50/);
  assert.match(asText(financialExport(state)), /Private deposit/);
  assert.equal((await asPdf(order)).subarray(0, 4).toString(), "%PDF");
  assert.equal((await asExcel(order)).subarray(0, 2).toString(), "PK");
});
