"use client";

import { CopyPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { allocate, lineUnitPrice, pence, pounds, priceInput } from "@/lib/bill";
import { upsert, type EventState, type Expense, type Line } from "@/lib/model";
import { Card, Empty, Feedback, Modal, PersonSelect, type Notice, type Save } from "./ui";

export function Expenses({ state, stage, save, notify }: { state: EventState; stage: Expense["stage"]; save: Save; notify: Notice }) {
  const [editing, setEditing] = useState<Expense | null>(null);
  const [person, setPerson] = useState("");
  const [adjust, setAdjust] = useState<Line | null>(null);
  const expenses = state.expenses.filter(expense => expense.stage === stage);
  const night = stage === "night";
  const selected = state.participants.find(p => p.id === person) ?? state.participants[0];
  const order = state.orders.find(o => o.personId === selected?.id);

  function changeExpense(expense: Expense, message = "Expense saved") {
    return save(current => ({ ...current, expenses: upsert(current.expenses, expense) }), message);
  }

  function newExpense() {
    if (!state.participants.length) { notify("Add a participant in the Event section first.", true); return; }
    setEditing({ id: crypto.randomUUID(), stage, name: "", quantity: 1, price: 0, note: "", people: [] });
  }

  async function priceAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adjust || !selected) return;
    const text = String(new FormData(event.currentTarget).get("actual-price") ?? "").trim();
    const actualPrice = pence(text);
    if (text && actualPrice === null) { notify("Enter the actual unit price in pounds.", true); return; }
    const result = await save(current => ({
      ...current, orders: current.orders.map(order => order.personId !== selected.id ? order : ({
        ...order, lines: order.lines.map(line => line.id === adjust.id ? { ...line, actualPrice } : line),
      })),
    }), text ? "Actual price saved" : "Original price restored");
    if (result) setAdjust(null);
  }

  return <>
    <Card title={night ? "On-the-night expenses" : "Shared pre-orders"}
      subtitle={night ? "Add extra food, drinks and other restaurant charges." : "Divide a shared dish or drink equally among the people you choose."}
      actions={<button className="button primary" type="button" onClick={newExpense}><Plus size={17} />{night ? "Add expense" : "Add shared item"}</button>}>
      {expenses.length === 0 ? <Empty>{night ? "No additional expenses recorded." : "No shared items added."}</Empty> : <ul className="plain-list">
        {expenses.map(expense => {
          const allocation = allocate(expense.price * expense.quantity, expense.people.map(id => ({ id, weight: 1 })));
          return <li key={expense.id}>
            <div><strong>{expense.quantity} × {expense.name}</strong>
              <small>{expense.people.map(id => `${state.participants.find(p => p.id === id)?.name} ${pounds(allocation.get(id) ?? 0)}`).join(" · ")}</small>
              {expense.note && <small>{expense.note}</small>}
            </div>
            <div className="button-row">
              <strong className="money">{pounds(expense.price * expense.quantity)}</strong>
              {night && <button className="button quiet icon-only" type="button" aria-label={`Add another ${expense.name}`} onClick={() => void changeExpense({ ...expense, id: crypto.randomUUID(), quantity: 1 }, `Another ${expense.name} added`)}><CopyPlus size={17} /></button>}
              <button className="button quiet icon-only" type="button" aria-label={`Edit ${expense.name}`} onClick={() => setEditing(expense)}><Pencil size={16} /></button>
              <button className="button quiet icon-only" type="button" aria-label={`Remove ${expense.name}`} onClick={() => void save(current => ({ ...current, expenses: current.expenses.filter(e => e.id !== expense.id) }), "Expense removed")}><Trash2 size={16} /></button>
            </div>
          </li>;
        })}
      </ul>}
    </Card>
    {night && <Card title="Pre-order price adjustments" subtitle="Update a pre-ordered dish if the restaurant charged a different price."
      actions={selected && <PersonSelect people={state.participants} personId={selected.id} onChange={setPerson} />}>
      {!order?.lines.length ? <Empty>No pre-ordered dishes for this participant.</Empty> : <ul className="plain-list">{order.lines.map(line =>
        <li key={line.id}><div><strong>{line.name}</strong><small>{pounds(lineUnitPrice(line))} each{line.actualPrice !== null ? " · adjusted" : ""}</small></div>
          <button className="button secondary" type="button" onClick={() => setAdjust(line)}><Pencil size={16} /> Adjust price</button></li>)}</ul>}
    </Card>}
    {editing && <ExpenseForm expense={editing} state={state} onClose={() => setEditing(null)} onSave={async expense => {
      if (await changeExpense(expense)) setEditing(null);
    }} />}
    {adjust && <Modal title={`Adjust ${adjust.name}`} close={() => setAdjust(null)}>
      <form className="stack" onSubmit={priceAdjustment}>
        <label>Actual unit price including selected options (£)<input name="actual-price" inputMode="decimal" defaultValue={priceInput(adjust.actualPrice)}
          placeholder={priceInput(lineUnitPrice({ ...adjust, actualPrice: null }))} /></label>
        <p className="muted">Leave the field blank to use the original unit price.</p>
        <button className="button primary" type="submit">Save price</button>
      </form>
    </Modal>}
  </>;
}

function ExpenseForm({ expense, state, onClose, onSave }: { expense: Expense; state: EventState; onClose: () => void; onSave: (expense: Expense) => Promise<void> }) {
  const [name, setName] = useState(expense.name);
  const [price, setPrice] = useState(expense.name ? priceInput(expense.price) : "");
  const [qty, setQty] = useState(expense.quantity);
  const [people, setPeople] = useState(expense.people);
  const [sharing, setSharing] = useState(expense.stage === "pre" || expense.people.length > 1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [menuItem, setMenuItem] = useState("");
  const [choices, setChoices] = useState<string[]>([]);
  const items = state.menus.flatMap(menu => menu.items).filter(item => item.available && item.price !== null);
  const dish = items.find(item => item.id === menuItem);
  const parsed = pence(price);
  const split = !people.length || parsed === null ? new Map<string, number>() : allocate(parsed * qty, people.map(id => ({ id, weight: 1 })));

  function applyChoice(id: string, groupId: string, checked: boolean) {
    if (!dish) return;
    const group = dish.groups.find(group => group.id === groupId)!;
    const next = checked
      ? [...(group.max === 1 ? choices.filter(choice => !group.choices.some(option => option.id === choice)) : choices), id]
      : choices.filter(choice => choice !== id);
    setChoices(next);
    setPrice(priceInput((dish.price ?? 0) + dish.groups.flatMap(group => group.choices).filter(choice => next.includes(choice.id)).reduce((sum, choice) => sum + choice.price, 0)));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (parsed === null || !people.length) { setError("Enter a valid unit price and select who will pay."); return; }
    if (dish?.groups.some(group => {
      const count = group.choices.filter(choice => choices.includes(choice.id)).length;
      return count < group.min || count > group.max;
    })) { setError("Choose the required menu options or switch to a custom item."); return; }
    const selected = dish?.groups.flatMap(group => group.choices).filter(choice => choices.includes(choice.id)).map(choice => choice.name) ?? [];
    const note = String(form.get("note") ?? "");
    setBusy(true);
    await onSave({ ...expense, name: name.trim(), price: parsed, quantity: qty, people,
      note: [...selected, note].filter(Boolean).join(" · ").slice(0, 4000) });
    setBusy(false);
  }

  return <Modal title={expense.name ? "Edit expense" : expense.stage === "pre" ? "Add a shared item" : "Add an expense"} close={onClose}>
    <form className="stack" onSubmit={submit}>
      {!!items.length && <label>Choose from the menu<select value={menuItem} onChange={e => {
        const item = items.find(item => item.id === e.target.value);
        setMenuItem(e.target.value); setChoices([]);
        if (item) { setName(item.name); setPrice(priceInput(item.price)); }
      }}><option value="">Custom item</option>{items.map(item => <option key={item.id} value={item.id}>{item.name} · {item.category}</option>)}</select></label>}
      {dish?.groups.map(group => <fieldset className="choice-group" key={group.id}><legend>{group.name}</legend>
        {group.choices.map(choice => {
          const checked = choices.includes(choice.id);
          return <label className="check" key={choice.id}><input type={group.min === 1 && group.max === 1 ? "radio" : "checkbox"}
            name={group.id} checked={checked} onChange={e => applyChoice(choice.id, group.id, e.target.checked)}
            disabled={group.max > 1 && !checked && group.choices.filter(option => choices.includes(option.id)).length >= group.max} />
            {choice.name} {choice.price ? `(+${pounds(choice.price)})` : "· included"}</label>;
        })}</fieldset>)}
      <label>Item description<input value={name} onChange={e => setName(e.target.value)} maxLength={160} required /></label>
      <div className="form-grid">
        <label>Quantity<input type="number" min={1} max={999} value={qty || ""} onChange={e => setQty(Number(e.target.value))} required /></label>
        <label>Unit price (£)<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} required /></label>
      </div>
      {expense.stage === "night" && <label>Charge type<select value={sharing ? "shared" : "individual"} onChange={e => {
        const share = e.target.value === "shared"; setSharing(share); if (!share) setPeople(people.slice(0, 1));
      }}><option value="individual">Individual</option><option value="shared">Shared</option></select></label>}
      {sharing ? <fieldset className="choice-group"><legend>Split between</legend>
        <button className="text-button" type="button" onClick={() => setPeople(state.participants.filter(p => p.attending !== "no").map(p => p.id))}>Select all attendees</button>
        <div className="checkbox-grid">{state.participants.map(person => <label className="check" key={person.id}>
          <input type="checkbox" checked={people.includes(person.id)} onChange={e => setPeople(e.target.checked ? [...people, person.id] : people.filter(id => id !== person.id))} />
          <span>{person.name}{person.attending === "no" ? " (not attending)" : ""}</span>{split.has(person.id) && <strong>{pounds(split.get(person.id)!)}</strong>}
        </label>)}</div>
      </fieldset> : <PersonSelect people={state.participants} personId={people[0] ?? ""} onChange={id => setPeople([id])} label="Charged to" />}
      <label>Comments<input name="note" defaultValue={expense.note} maxLength={4000} /></label>
      <button className="button primary" type="submit" disabled={busy}>Save {expense.stage === "pre" ? "shared item" : "expense"}{parsed !== null ? ` · ${pounds(parsed * qty)}` : ""}</button>
    </form>
    <Feedback message={error} error />
  </Modal>;
}
