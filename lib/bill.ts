import type { EventState, Line, MenuItem } from "./model";

export function pence(text: string): number | null {
  const match = text.trim().match(/^£?(\d{1,6})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const result = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return result <= 10_000_000 ? result : null;
}

export const pounds = (amount: number) => new Intl.NumberFormat("en-GB", {
  style: "currency", currency: "GBP",
}).format(amount / 100);

export const priceInput = (amount: number | null) => amount === null ? "" : (amount / 100).toFixed(2);
export const lineUnitPrice = (line: Line) => line.actualPrice ?? line.price + line.choices.reduce((sum, choice) => sum + choice.price, 0);
export const lineTotal = (line: Line) => lineUnitPrice(line) * line.quantity;
export function minimumPrice(item: MenuItem) {
  if (item.price === null) return null;
  return item.price + item.groups.reduce((subtotal, group) => subtotal +
    group.choices.map(choice => choice.price).sort((a, b) => a - b).slice(0, group.min).reduce((sum, price) => sum + price, 0), 0);
}

export function allocate(total: number, weights: { id: string; weight: number }[]) {
  const combined = weights.reduce((sum, row) => sum + BigInt(row.weight), 0n);
  if (combined === 0n) return new Map(weights.map(row => [row.id, 0]));
  const parts = weights.map(row => {
    const value = BigInt(total) * BigInt(row.weight);
    return { id: row.id, amount: Number(value / combined), remainder: value % combined };
  }).sort((a, b) => a.remainder === b.remainder
    ? (a.id < b.id ? -1 : a.id === b.id ? 0 : 1)
    : a.remainder > b.remainder ? -1 : 1);
  const remainder = total - parts.reduce((sum, row) => sum + row.amount, 0);
  return new Map(parts.map((row, index) => [row.id, row.amount + Number(index < remainder)]));
}

export function calculateBill(state: EventState) {
  const people = new Map(state.participants.map(person => [person.id, {
    person, lines: state.orders.find(order => order.personId === person.id)?.lines ?? [],
    allocations: [] as { id: string; name: string; amount: number; stage: "pre" | "night" }[],
    pre: 0, night: 0, paid: 0, subtotal: 0, service: 0, total: 0, due: 0,
  }]));
  for (const row of people.values()) {
    if (row.person.attending !== "no") row.pre = row.lines.reduce((sum, line) => sum + lineTotal(line), 0);
    else row.lines = [];
  }
  for (const expense of state.expenses) {
    const parts = allocate(expense.price * expense.quantity, expense.people.map(id => ({ id, weight: 1 })));
    for (const [id, amount] of parts) {
      const row = people.get(id)!;
      row[expense.stage] += amount;
      row.allocations.push({ id: expense.id, name: expense.name, amount, stage: expense.stage });
    }
  }
  for (const payment of state.payments) people.get(payment.personId)!.paid += payment.amount;
  const rows = [...people.values()];
  for (const row of rows) row.subtotal = row.pre + row.night;
  const sum = (key: "pre" | "night" | "subtotal" | "paid") => rows.reduce((total, row) => total + row[key], 0);
  const subtotal = sum("subtotal");
  const service = Number((BigInt(subtotal) * BigInt(state.details.serviceBps) + 5000n) / 10000n);
  const apportioned = allocate(service, rows.map(row => ({ id: row.person.id, weight: row.subtotal })));
  for (const row of rows) {
    row.service = apportioned.get(row.person.id) ?? 0;
    row.total = row.subtotal + row.service;
    row.due = row.total - row.paid;
  }
  return {
    rows, pre: sum("pre"), night: sum("night"), subtotal, service,
    total: subtotal + service, paid: sum("paid"), due: subtotal + service - sum("paid"),
  };
}

export function makeLine(item: MenuItem, menuId: string, selected: string[], quantity: number, note: string): Line {
  if (!item.available || item.price === null) throw new Error("This item needs an available price before it can be ordered.");
  const choices = item.groups.flatMap(group => {
    const picks = group.choices.filter(choice => selected.includes(choice.id));
    if (picks.length < group.min || picks.length > group.max) throw new Error(`Check your selections for ${group.name}.`);
    return picks.map(choice => ({ groupId: group.id, choiceId: choice.id, name: choice.name, price: choice.price }));
  });
  return { id: crypto.randomUUID(), itemId: item.id, menuId, name: item.name, category: item.category,
    price: item.price, quantity, choices, note, actualPrice: null };
}

export function needsReview(line: Line, state: EventState) {
  const item = state.menus.find(menu => menu.id === line.menuId)?.items.find(item => item.id === line.itemId);
  return !item || !item.available || item.name !== line.name || item.category !== line.category || item.price !== line.price ||
    line.choices.some(pick => !item.groups.some(group => group.id === pick.groupId &&
      group.choices.some(choice => choice.id === pick.choiceId && choice.name === pick.name && choice.price === pick.price))) ||
    item.groups.some(group => {
      const count = line.choices.filter(choice => choice.groupId === group.id).length;
      return count < group.min || count > group.max;
    });
}

export function rankDates(state: EventState) {
  const counts = state.dates.map(date => {
    const responses = state.responses.filter(r => r.dateId === date.id);
    return {
      ...date, yes: responses.filter(r => r.value === "yes").length,
      maybe: responses.filter(r => r.value === "maybe").length,
      no: responses.filter(r => r.value === "no").length,
      outstanding: state.participants.length - responses.length,
    };
  }).sort((a, b) => b.yes - a.yes || b.maybe - a.maybe || Date.parse(a.time) - Date.parse(b.time));
  return counts.map(row => ({ ...row, recommended: (row.yes + row.maybe) > 0 &&
    row.yes === counts[0].yes && row.maybe === counts[0].maybe }));
}
