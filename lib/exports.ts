import type { EventState } from "./model";
import { calculateBill, lineTotal, pounds } from "./bill";

export type ExportSection = { name: string; columns: string[]; rows: (string | number)[][] };
export type ExportData = { title: string; metadata: string[]; sections: ExportSection[] };

function dateAndTime(time: string) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(time));
}

export function restaurantExport(state: EventState): ExportData {
  const people = state.participants.filter(person => person.attending !== "no");
  const category = new Map<string, ExportSection>();
  const quantities = new Map<string, { name: string; count: number; options: string; people: Set<string> }>();
  const totals = new Map<string, { name: string; category: string; count: number }>();
  const notes: string[][] = [];
  for (const person of people) {
    const order = state.orders.find(o => o.personId === person.id);
    if (!order) continue;
    if (order.dietary || order.note) notes.push([person.name, order.dietary, order.note]);
    for (const line of order.lines) {
      let section = category.get(line.category);
      if (!section) {
        section = { name: line.category, columns: ["Participant", "Dish", "Qty", "Choices and item notes"], rows: [] };
        category.set(line.category, section);
      }
      const options = [...line.choices.map(choice => choice.name), line.note].filter(Boolean).join(", ");
      section.rows.push([person.name, line.name, line.quantity, options]);
      const itemKey = JSON.stringify([line.category, line.name, options]);
      const totalKey = JSON.stringify([line.category, line.name]);
      const dish = totals.get(totalKey) ?? { name: line.name, category: line.category, count: 0 };
      dish.count += line.quantity;
      totals.set(totalKey, dish);
      const existing = quantities.get(itemKey) ?? { name: line.name, count: 0, options, people: new Set<string>() };
      existing.count += line.quantity;
      existing.people.add(person.name);
      quantities.set(itemKey, existing);
    }
  }
  const date = state.dates.find(d => d.id === state.confirmedId);
  const shared = state.expenses.filter(e => e.stage === "pre");
  for (const expense of shared) {
    const key = JSON.stringify(["Shared pre-order", expense.name]);
    const item = totals.get(key) ?? { name: expense.name, category: "Shared pre-order", count: 0 };
    item.count += expense.quantity;
    totals.set(key, item);
  }
  return {
    title: state.details.name + " · Restaurant pre-order",
    metadata: [state.details.restaurant, date ? dateAndTime(date.time) : "Date to be confirmed",
      `${people.length} expected • ${people.filter(p => p.attending === "yes").length} confirmed`,
      people.map(person => person.name).join(", ")].filter(Boolean),
    sections: [
      ...category.values(),
      { name: "Shared pre-orders", columns: ["Dish", "Qty", "Participants", "Notes"], rows: shared.map(e =>
        [e.name, e.quantity, e.people.map(id => state.participants.find(person => person.id === id)?.name).join(", "), e.note]) },
      { name: "Dietary requirements and requests", columns: ["Participant", "Dietary requirements", "Requests"], rows: notes },
      { name: "Kitchen quantities", columns: ["Dish", "Category", "Qty"], rows: [...totals.values()].map(dish => [dish.name, dish.category, dish.count]) },
      { name: "Preparation breakdown", columns: ["Dish", "Qty", "Preparation", "Participants"], rows:
        [...[...quantities.values()].map(item => [item.name, item.count, item.options, [...item.people].join(", ")]),
          ...shared.map(e => [e.name, e.quantity, e.note, "Shared"])] },
    ].filter(section => section.rows.length),
  };
}

export function financialExport(state: EventState): ExportData {
  const bill = calculateBill(state);
  return {
    title: state.details.name + " · Bill and payments",
    metadata: [state.details.restaurant, `Total ${pounds(bill.total)}  •  Paid ${pounds(bill.paid)}  •  Balance ${pounds(bill.due)}`].filter(Boolean),
    sections: [
      { name: "Participant balances", columns: ["Participant", "Pre-orders", "On the night", "Service", "Total", "Paid", "Balance"], rows: bill.rows.map(row =>
        [row.person.name, ...[row.pre, row.night, row.service, row.total, row.paid, row.due].map(amount => amount / 100)]) },
      { name: "Itemised charges", columns: ["Participant", "Charge", "Choices or stage", "Amount"], rows: bill.rows.flatMap(row => [
        ...row.lines.map(line => [row.person.name, `${line.quantity} × ${line.name}`, line.choices.map(pick => pick.name).join(", "), lineTotal(line) / 100]),
        ...row.allocations.map(expense => [row.person.name, expense.name, expense.stage === "pre" ? "Shared pre-order" : "On the night", expense.amount / 100]),
      ]) },
      { name: "Payment records", columns: ["Participant", "Date", "Note", "Amount"], rows: state.payments.map(payment =>
        [state.participants.find(p => p.id === payment.personId)?.name ?? "", dateAndTime(payment.date), payment.note, payment.amount / 100]) },
    ].filter(section => section.rows.length),
  };
}

export function asText(data: ExportData) {
  return [data.title, ...data.metadata, ...data.sections.flatMap(section => [
    "", section.name, ...section.rows.map(row => row.filter(value => value !== "").join(" | ")),
  ])].join("\n");
}
