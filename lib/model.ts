import { z } from "zod";

const id = z.uuid();
const name = z.string().trim().min(1).max(160);
const notes = z.string().max(4000);
const date = z.iso.datetime({ offset: true });
const money = z.int().min(0).max(100_000_00);
const quantity = z.int().min(1).max(999);
const choice = z.object({ id, name, price: money });
const group = z.object({
  id, name, min: z.int().min(0).max(40), max: z.int().min(1).max(40),
  choices: z.array(choice).min(1).max(40),
}).refine(g => g.min <= g.max && g.max <= g.choices.length && unique(g.choices.map(c => c.id)), "Check choice limits and duplicate options");

export const menuItemSchema = z.object({
  id, name, category: name, description: notes, dietary: notes,
  price: money.nullable(), available: z.boolean(), uncertain: z.boolean(),
  groups: z.array(group).max(20).refine(groups => unique(groups.map(g => g.id))),
});
export const menuSchema = z.object({
  id, name, original: z.object({ id, name: z.string().min(1).max(255) }).nullable(),
  warnings: z.array(z.string().max(500)).max(20), items: z.array(menuItemSchema).max(500),
});
export const responseSchema = z.enum(["yes", "maybe", "no"]);
export const participantSchema = z.object({ id, name, attending: z.enum(["pending", "yes", "no"]) });
const selection = z.object({ groupId: id, choiceId: id, name, price: money });
export const lineSchema = z.object({
  id, itemId: id, menuId: id, name, category: name, price: money, quantity,
  choices: z.array(selection).max(120), note: notes, actualPrice: money.nullable(),
});
const detail = z.object({
  name, restaurant: z.string().max(160), address: z.string().max(500),
  website: z.string().max(500).refine(value => {
    if (!value) return true;
    try { return ["https:", "http:"].includes(new URL(value).protocol); }
    catch { return false; }
  }, "Enter a website beginning with https:// or http://"),
  notes, deadline: date.nullable(), serviceBps: z.int().min(0).max(10_000),
});
export const expenseSchema = z.object({
  id, stage: z.enum(["pre", "night"]), name, quantity, price: money, note: notes,
  people: z.array(id).min(1).max(100).refine(unique, "Select each person once"),
});
const order = z.object({
  personId: id, note: notes, dietary: notes, complete: z.boolean(), lines: z.array(lineSchema).max(100),
});
const response = z.object({ personId: id, dateId: id, value: responseSchema });
const payment = z.object({ id, personId: id, amount: money.min(1), note: notes, date });

export const eventSchema = z.object({
  details: detail, participants: z.array(participantSchema).max(100),
  dates: z.array(z.object({ id, time: date })).max(30), confirmedId: id.nullable(),
  responses: z.array(response).max(3000),
  menus: z.array(menuSchema).max(15), orders: z.array(order).max(100),
  expenses: z.array(expenseSchema).max(500), payments: z.array(payment).max(500),
}).superRefine((state, ctx) => {
  const people = new Set(state.participants.map(p => p.id));
  const dates = new Set(state.dates.map(d => d.id));
  const invalid = [
    state.participants, state.dates, state.menus, state.expenses, state.payments,
  ].some(records => !unique(records.map(r => r.id))) ||
    !unique(state.participants.map(p => p.name.toLowerCase())) ||
    !unique(state.dates.map(d => Date.parse(d.time))) ||
    !unique(state.responses.map(r => r.personId + r.dateId)) ||
    !unique(state.orders.map(o => o.personId)) ||
    (state.confirmedId !== null && !dates.has(state.confirmedId)) ||
    state.responses.some(r => !people.has(r.personId) || !dates.has(r.dateId)) ||
    state.orders.some(o => !people.has(o.personId) || !unique(o.lines.map(l => l.id)) ||
      o.lines.some(l => !unique(l.choices.map(c => c.groupId + c.choiceId)))) ||
    state.expenses.some(e => e.people.some(p => !people.has(p))) ||
    state.payments.some(p => !people.has(p.personId)) ||
    !unique(state.menus.flatMap(m => m.items.map(i => i.id)));
  if (invalid) ctx.addIssue({ code: "custom", message: "Check for duplicate names, dates or invalid participant allocations" });
});

function unique<T>(values: T[]) {
  return new Set(values).size === values.length;
}

export const codeSchema = z.string().trim().toUpperCase().regex(/^[A-F0-9]{10}$/, "Enter the 10-character event code");
export const credentialsSchema = z.object({ code: codeSchema, password: z.string().min(1).max(128) });
export const createSchema = z.object({ name });

export type EventState = z.infer<typeof eventSchema>;
export type Participant = z.infer<typeof participantSchema>;
export type Menu = z.infer<typeof menuSchema>;
export type MenuItem = z.infer<typeof menuItemSchema>;
export type ChoiceGroup = z.infer<typeof group>;
export type Line = z.infer<typeof lineSchema>;
export type Expense = z.infer<typeof expenseSchema>;
export type ResponseValue = z.infer<typeof responseSchema>;
export type Order = z.infer<typeof order>;
export type Snapshot = { code: string; version: number; lastActivityAt: string; state: EventState };

export function emptyEvent(name: string): EventState {
  return {
    details: { name, restaurant: "", address: "", website: "", notes: "", deadline: null, serviceBps: 0 },
    participants: [], dates: [], confirmedId: null, responses: [], menus: [], orders: [], expenses: [], payments: [],
  };
}

export function emptyOrder(personId: string): Order {
  return { personId, note: "", dietary: "", complete: false, lines: [] };
}

export function upsert<T extends { id: string }>(rows: T[], value: T) {
  return rows.some(row => row.id === value.id) ? rows.map(row => row.id === value.id ? value : row) : [...rows, value];
}
