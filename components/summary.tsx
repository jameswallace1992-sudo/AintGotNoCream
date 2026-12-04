"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { calculateBill, lineTotal, pence, pounds, priceInput } from "@/lib/bill";
import { asText, restaurantExport } from "@/lib/exports";
import type { EventState, Snapshot } from "@/lib/model";
import { Card, Copy, dateLabel, Download, Empty, Feedback, Modal, PersonSelect, type Notice, type Save } from "./ui";

type Bill = ReturnType<typeof calculateBill>;
export function Summary({ event, save, notify }: { event: Snapshot; save: Save; notify: Notice }) {
  const state = event.state;
  const bill = calculateBill(state);
  const [service, setService] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const base = `/api/events/${event.code}/export`;
  const rows = bill.rows.filter(row => row.person.attending !== "no" || row.allocations.length > 0 || row.paid > 0);
  return <>
    <div className="event-grid">
      <Card title="Group bill" actions={<button className="button secondary" type="button" onClick={() => setService(true)}><Pencil size={16} /> Service charge</button>}>
        <dl className="totals-list">
          <div><dt>Pre-orders</dt><dd>{pounds(bill.pre)}</dd></div>
          <div><dt>On-the-night expenses</dt><dd>{pounds(bill.night)}</dd></div>
          <div><dt>Subtotal</dt><dd>{pounds(bill.subtotal)}</dd></div>
          <div><dt>Service charge ({state.details.serviceBps / 100}%)</dt><dd>{pounds(bill.service)}</dd></div>
          <div className="total"><dt>Total bill</dt><dd>{pounds(bill.total)}</dd></div>
          <div><dt>Payments recorded</dt><dd>{pounds(bill.paid)}</dd></div>
          <div><dt>{bill.due < 0 ? "Group credit" : "Group balance"}</dt><dd>{pounds(Math.abs(bill.due))}</dd></div>
        </dl>
      </Card>
      <Card title="Exports">
        <div className="export-block"><h3>Restaurant pre-order</h3>
          <div className="button-row"><Download label="PDF" url={`${base}?format=pdf`} notify={notify} /><Download label="Excel" url={`${base}?format=xlsx`} notify={notify} />
            <Copy label="Copy text" text={asText(restaurantExport(state))} notify={notify} /></div>
          <details className="disclosure"><summary>Preview plain text</summary><textarea aria-label="Restaurant pre-order text" rows={7} readOnly value={asText(restaurantExport(state))} /></details>
        </div>
        <div className="export-block"><h3>Participant bill and payments</h3>
          <div className="button-row"><Download label="Bill PDF" url={`${base}?view=bill&format=pdf`} notify={notify} /><Download label="Bill Excel" url={`${base}?view=bill&format=xlsx`} notify={notify} /></div>
        </div>
      </Card>
    </div>
    <Card title="Participant balances" actions={rows.length > 0 && <button className="button primary" type="button" onClick={() => setPaying(rows[0].person.id)}><Plus size={17} /> Record payment</button>}>
      {!rows.length && <Empty>Add participants to see individual totals.</Empty>}
      {rows.map(row => <details className="disclosure balance-row" key={row.person.id}>
        <summary><strong>{row.person.name}</strong><span className={`status ${row.due > 0 ? "maybe" : "yes"}`}>{row.due > 0 ? `${pounds(row.due)} due` : row.due < 0 ? `${pounds(-row.due)} credit` : row.total ? "Paid" : "No balance"}</span></summary>
        <ul className="plain-list">{row.lines.map(line => <li key={line.id}>
          <div><strong>{line.quantity} × {line.name}</strong>{line.choices.length > 0 && <small>{line.choices.map(choice => choice.name).join(", ")}</small>}</div>
          <span className="money">{pounds(lineTotal(line))}</span>
        </li>)}
        {row.allocations.map(expense => <li key={expense.id}><div><strong>{expense.name}</strong><small>{expense.stage === "pre" ? "Shared pre-order" : "On the night"}</small></div><span className="money">{pounds(expense.amount)}</span></li>)}</ul>
        <dl className="totals-list">
          <div><dt>Subtotal</dt><dd>{pounds(row.subtotal)}</dd></div><div><dt>Service charge</dt><dd>{pounds(row.service)}</dd></div>
          <div className="total"><dt>Total</dt><dd>{pounds(row.total)}</dd></div><div><dt>Payments</dt><dd>{pounds(row.paid)}</dd></div>
        </dl>
        {state.payments.filter(p => p.personId === row.person.id).length > 0 && <ul className="plain-list">
          {state.payments.filter(payment => payment.personId === row.person.id).map(payment => <li key={payment.id}>
            <div><strong>{pounds(payment.amount)}</strong><small>{dateLabel(payment.date)}{payment.note ? ` · ${payment.note}` : ""}</small></div>
            <button className="button quiet icon-only" type="button" aria-label={`Remove ${pounds(payment.amount)} payment`}
              onClick={() => void save(current => ({ ...current, payments: current.payments.filter(p => p.id !== payment.id) }), "Payment removed")}><Trash2 size={16} /></button>
          </li>)}</ul>}
        <div className="button-row">
          <button className="button secondary" type="button" onClick={() => setPaying(row.person.id)}>Record payment</button>
          {row.due > 0 && <button className="button primary" type="button" onClick={() => void save(current => {
            const due = calculateBill(current).rows.find(r => r.person.id === row.person.id)?.due ?? 0;
            return due <= 0 ? current : { ...current, payments: [...current.payments,
              { id: crypto.randomUUID(), personId: row.person.id, amount: due, note: "Marked paid", date: new Date().toISOString() }] };
          }, "Marked as paid")}>Mark fully paid</button>}
        </div>
      </details>)}
    </Card>
    {service && <Modal title="Service charge" close={() => setService(false)}>
      <form className="stack" onSubmit={async event => {
        event.preventDefault();
        const serviceBps = Math.round(Number(new FormData(event.currentTarget).get("service")) * 100);
        if (await save(current => ({ ...current, details: { ...current.details, serviceBps } }), "Service charge saved")) setService(false);
      }}>
        <p>The charge is split in proportion to each person’s subtotal.</p>
        <label>Service charge (%)<input name="service" type="number" min={0} max={100} step="0.01" defaultValue={state.details.serviceBps / 100} required /></label>
        <button className="button primary" type="submit">Save service charge</button>
      </form>
    </Modal>}
    {paying && <PaymentForm start={paying} state={state} rows={rows} save={save} close={() => setPaying(null)} />}
  </>;
}

function PaymentForm({ start, state, rows, save, close }: { start: string; state: EventState; rows: Bill["rows"]; save: Save; close: () => void }) {
  const [person, setPerson] = useState(start);
  const [error, setError] = useState("");
  const [amount, setAmount] = useState(priceInput(Math.max(0, rows.find(row => row.person.id === start)?.due ?? 0)));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const value = pence(amount);
    if (!value) { setError("Enter a payment amount above zero."); return; }
    if (await save(current => ({ ...current, payments: [...current.payments, {
      id: crypto.randomUUID(), personId: person, amount: value, note: String(input.get("note") ?? ""), date: new Date().toISOString(),
    }] }), "Payment recorded")) close();
  }
  return <Modal title="Record a payment" close={close}>
    <form className="stack" onSubmit={submit}>
      <PersonSelect people={state.participants} personId={person} onChange={id => {
        setPerson(id); setAmount(priceInput(Math.max(0, rows.find(row => row.person.id === id)?.due ?? 0)));
      }} />
      <label>Amount paid (£)<input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" required /></label>
      <label>Note<input name="note" maxLength={4000} placeholder="e.g. deposit" /></label>
      <button className="button primary" type="submit">Save payment</button>
    </form>
    <Feedback message={error} error />
  </Modal>;
}
