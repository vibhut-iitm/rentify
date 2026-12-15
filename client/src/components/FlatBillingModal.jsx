import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
import { api } from "../api";

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function centsPerMember(total, members, shareField) {
  if (!members.length) return [];
  const hasConfiguredShare = members.some((member) => member[shareField] !== null && member[shareField] !== undefined);
  const configured = hasConfiguredShare && members.every((member) => member[shareField] !== null && member[shareField] !== undefined);
  if (hasConfiguredShare && !configured) return members.map((member) => ({ name: member.fullName, amount: 0 }));
  const weights = configured ? members.map((member) => Number(member[shareField])) : members.map(() => 1);
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightTotal <= 0 || (configured && Math.abs(weightTotal - 100) > 0.01)) {
    return members.map((member) => ({ name: member.fullName, amount: 0 }));
  }

  const totalCents = Math.round(total * 100);
  const exactShares = weights.map((weight) => (totalCents * weight) / weightTotal);
  const cents = exactShares.map(Math.floor);
  let remainder = totalCents - cents.reduce((sum, value) => sum + value, 0);
  const order = exactShares
    .map((share, index) => ({ index, fraction: share - cents[index] }))
    .sort((left, right) => right.fraction - left.fraction);
  for (let index = 0; index < remainder; index += 1) cents[order[index].index] += 1;
  return members.map((member, index) => ({ name: member.fullName, amount: cents[index] / 100 }));
}

const money = (amount) => `₹${Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function FlatBillingModal({ open, flat, members, onClose, onCreated }) {
  const [billingMonth, setBillingMonth] = useState(currentMonth);
  const [dueDate, setDueDate] = useState(`${currentMonth()}-06`);
  const [currentReading, setCurrentReading] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitLock = useRef(false);
  const previousReading = Number(flat.latestMeterReading?.currentReading ?? 0);

  useEffect(() => {
    if (!open) return;
    const month = currentMonth();
    setBillingMonth(month);
    setDueDate(`${month}-06`);
    setCurrentReading("");
    setError("");
  }, [open, flat.id]);

  const unitsConsumed = Math.max(0, Number(currentReading || 0) - previousReading);
  const electricityTotal = unitsConsumed * 8;
  const electricityShares = useMemo(
    () => centsPerMember(electricityTotal, members, "utilitySharePercent"),
    [electricityTotal, members]
  );
  const rentShares = useMemo(
    () => centsPerMember(Number(flat.monthlyRent), members, "rentSharePercent"),
    [flat.monthlyRent, members]
  );
  const memberCount = members.length;
  const splitRulesIncomplete = ["rentSharePercent", "utilitySharePercent"].some((field) => {
    const hasAny = members.some((member) => member[field] !== null && member[field] !== undefined);
    if (!hasAny) return false;
    if (members.some((member) => member[field] === null || member[field] === undefined)) return true;
    const total = members.reduce((sum, member) => sum + Number(member[field]), 0);
    return Math.abs(total - 100) > 0.01;
  });

  if (!open) return null;

  async function submit(event) {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;
    setError("");
    if (!memberCount) {
      setError("Approve at least one permanent member before creating an invoice.");
      submitLock.current = false;
      return;
    }
    if (Number(currentReading) < previousReading) {
      setError("Current reading must be greater than or equal to previous reading.");
      submitLock.current = false;
      return;
    }

    setSaving(true);
    try {
      const result = await api(`/landlord/flats/${flat.id}/monthly-invoices`, {
        method: "POST",
        body: JSON.stringify({ billingMonth, currentReading: Number(currentReading), dueDate })
      });
      await onCreated(result);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  }

  function changeMonth(value) {
    if (!value) return;
    setBillingMonth(value);
    setDueDate(`${value}-06`);
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="flat-billing-title">
      <div className="modal-panel billing-modal">
        <div className="modal-header">
          <div>
            <span className="eyebrow">{flat.name}</span>
            <h2 id="flat-billing-title">Create Monthly Invoice</h2>
          </div>
          <button className="icon-close" type="button" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        {error && <div className="alert">{error}</div>}
        <form className="billing-form" onSubmit={submit}>
          <div className="form-grid">
            <label>Billing month
              <input type="month" value={billingMonth} onChange={(event) => changeMonth(event.target.value)} required />
            </label>
            <label>Due date
              <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} required />
            </label>
          </div>

          {splitRulesIncomplete && <div className="alert">Configure complete split rules totaling 100% for every confirmed member before creating this invoice.</div>}
          <div className="form-grid">
            <label>Previous meter reading (units)
              <input value={previousReading} readOnly aria-describedby="previous-reading-note" />
              <small id="previous-reading-note">Loaded from the latest completed, landlord-verified billing cycle.</small>
            </label>
            <label>Current meter reading (units)
              <input type="number" min={previousReading} step="0.01" value={currentReading} onChange={(event) => setCurrentReading(event.target.value)} required />
            </label>
            <label>Electricity rate
              <input value="₹8 per unit" readOnly />
            </label>
            <label>Monthly flat rent
              <input value={money(flat.monthlyRent)} readOnly />
            </label>
          </div>
          <section className="billing-preview">
            <h3>Monthly invoice preview</h3>
            <div className="billing-preview-totals">
              <span>Rent<strong>{money(flat.monthlyRent)}</strong></span>
              <span>Electricity ({unitsConsumed.toLocaleString("en-IN")} units)<strong>{money(electricityTotal)}</strong></span>
              <span>Total for flat<strong>{money(Number(flat.monthlyRent) + electricityTotal)}</strong></span>
            </div>
            <div className="billing-share-list">
              {members.map((member, index) => (
                <span key={member.id}>
                  {member.fullName}
                  <strong>Rent {money(rentShares[index].amount)} · Electricity {money(electricityShares[index].amount)} · Total {money(rentShares[index].amount + electricityShares[index].amount)}</strong>
                </span>
              ))}
            </div>
            <p className="helper">The saved meter reading is used as the previous value. Each monthly invoice can be created only once.</p>
          </section>

          <button className="primary-button" type="submit" disabled={saving || !memberCount || splitRulesIncomplete || currentReading === "" || Number(currentReading) < previousReading}>
            {saving && <LoaderCircle className="loading-spinner" size={16} />}
            {saving ? "Creating..." : "Create Monthly Invoice"}
          </button>
        </form>
      </div>
    </div>
  );
}
