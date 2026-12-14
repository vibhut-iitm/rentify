import { useEffect, useMemo, useState } from "react";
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

export default function FlatBillingModal({ open, type, flat, members, onClose, onCreated }) {
  const [billingMonth, setBillingMonth] = useState(currentMonth);
  const [dueDate, setDueDate] = useState(`${currentMonth()}-06`);
  const [previousReading, setPreviousReading] = useState("0");
  const [currentReading, setCurrentReading] = useState("");
  const [ratePerUnit, setRatePerUnit] = useState("8");
  const [waterAmount, setWaterAmount] = useState("0");
  const [maintenanceAmount, setMaintenanceAmount] = useState("0");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const month = currentMonth();
    setBillingMonth(month);
    setDueDate(`${month}-06`);
    setPreviousReading(String(flat.latestMeterReading?.currentReading ?? 0));
    setCurrentReading("");
    setRatePerUnit(String(flat.electricityRate || 8));
    setWaterAmount("0");
    setMaintenanceAmount("0");
    setError("");
  }, [open, flat.id, flat.latestMeterReading?.currentReading, flat.electricityRate]);

  const unitsConsumed = Math.max(0, Number(currentReading || 0) - Number(previousReading || 0));
  const electricityTotal = unitsConsumed * Number(ratePerUnit || 0);
  const electricityShares = useMemo(
    () => centsPerMember(electricityTotal, members, "utilitySharePercent"),
    [electricityTotal, members]
  );
  const rentShares = useMemo(
    () => centsPerMember(Number(flat.monthlyRent), members, "rentSharePercent"),
    [flat.monthlyRent, members]
  );
  const waterShares = useMemo(
    () => centsPerMember(Number(waterAmount || 0), members, "utilitySharePercent"),
    [waterAmount, members]
  );
  const maintenanceShares = useMemo(
    () => centsPerMember(Number(maintenanceAmount || 0), members, "utilitySharePercent"),
    [maintenanceAmount, members]
  );
  const memberCount = members.length;
  const splitRulesIncomplete = ["rentSharePercent", "utilitySharePercent"].some((field) => {
    const hasAny = members.some((member) => member[field] !== null && member[field] !== undefined);
    return hasAny && members.some((member) => member[field] === null || member[field] === undefined);
  });

  if (!open) return null;

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!memberCount) {
      setError("Approve at least one permanent member before generating bills.");
      return;
    }
    if (type === "meter" && Number(currentReading) < Number(previousReading)) {
      setError("Current reading must be greater than or equal to previous reading.");
      return;
    }

    setSaving(true);
    try {
      const path = `/landlord/flats/${flat.id}/${type === "meter" ? "meter-reading" : "generate-bills"}`;
      const body = type === "meter"
        ? { billingMonth, previousReading: Number(previousReading), currentReading: Number(currentReading), ratePerUnit: Number(ratePerUnit), dueDate }
        : { billingMonth, dueDate, waterAmount: Number(waterAmount), maintenanceAmount: Number(maintenanceAmount) };
      const result = await api(path, { method: "POST", body: JSON.stringify(body) });
      await onCreated(result);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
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
            <h2 id="flat-billing-title">{type === "meter" ? "Enter Meter Reading" : "Generate Monthly Bills"}</h2>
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

          {type === "meter" ? (
            <>
              {splitRulesIncomplete && <div className="alert">Update split rules for every confirmed member before generating this bill.</div>}
              <div className="form-grid">
                <label>Previous reading (kWh)
                  <input type="number" min="0" step="0.01" value={previousReading} onChange={(event) => setPreviousReading(event.target.value)} required />
                </label>
                <label>Current reading (kWh)
                  <input type="number" min="0" step="0.01" value={currentReading} onChange={(event) => setCurrentReading(event.target.value)} required />
                </label>
                <label>Rate per unit (₹/kWh)
                  <input type="number" min="0" step="0.01" value={ratePerUnit} onChange={(event) => setRatePerUnit(event.target.value)} required />
                </label>
              </div>
              <section className="billing-preview">
                <h3>Electricity bill preview</h3>
                <div className="billing-preview-totals">
                  <span>Units consumed<strong>{unitsConsumed.toLocaleString("en-IN")} kWh</strong></span>
                  <span>Total electricity bill<strong>{money(electricityTotal)}</strong></span>
                </div>
                <div className="billing-share-list">
                  {electricityShares.map((share, index) => (
                    <span key={`${share.name}-${index}`}>{share.name}<strong>{money(share.amount)}</strong></span>
                  ))}
                </div>
              </section>
            </>
          ) : (
            <>
              {splitRulesIncomplete && <div className="alert">Update split rules for every confirmed member before generating these bills.</div>}
              <div className="form-grid">
                <label>Monthly rent (₹)
                  <input value={money(flat.monthlyRent)} readOnly />
                </label>
                <label>Water charge (₹, optional)
                  <input type="number" min="0" step="0.01" value={waterAmount} onChange={(event) => setWaterAmount(event.target.value)} />
                </label>
                <label>Maintenance charge (₹, optional)
                  <input type="number" min="0" step="0.01" value={maintenanceAmount} onChange={(event) => setMaintenanceAmount(event.target.value)} />
                </label>
              </div>
              <section className="billing-preview">
                <h3>Rent split preview</h3>
                <p>{memberCount} confirmed permanent member{memberCount === 1 ? "" : "s"}</p>
                <div className="billing-share-list">
                  {members.map((member, index) => {
                    const total = rentShares[index].amount + waterShares[index].amount + maintenanceShares[index].amount;
                    return (
                      <span key={member.id}>
                        {member.fullName}
                        <strong>
                          Rent {money(rentShares[index].amount)}
                          {Number(waterAmount) > 0 ? ` · Water ${money(waterShares[index].amount)}` : ""}
                          {Number(maintenanceAmount) > 0 ? ` · Maintenance ${money(maintenanceShares[index].amount)}` : ""}
                          {" · Total "}{money(total)}
                        </strong>
                      </span>
                    );
                  })}
                </div>
                <p className="helper">Optional water and maintenance charges use the utility split when configured, otherwise they are divided equally.</p>
              </section>
            </>
          )}

          <button className="primary-button" type="submit" disabled={saving || !memberCount || splitRulesIncomplete || (type === "meter" && currentReading === "")}>
            {saving && <LoaderCircle className="loading-spinner" size={16} />}
            {saving ? "Saving..." : type === "meter" ? "Save Reading & Create Bills" : "Generate Monthly Bills"}
          </button>
        </form>
      </div>
    </div>
  );
}
