import { useEffect, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
import { api } from "../api";

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function earliestAllowedDate(flat) {
  const latestRevisionDate = flat.rentRevisions?.[0]?.effectiveDate
    ? String(flat.rentRevisions[0].effectiveDate).slice(0, 10)
    : "";
  return latestRevisionDate > today() ? latestRevisionDate : today();
}

export default function RentUpdateModal({ open, flat, onClose, onUpdated }) {
  const [monthlyRent, setMonthlyRent] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(today);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitLock = useRef(false);

  useEffect(() => {
    if (!open) return;
    submitLock.current = false;
    setMonthlyRent(String(flat.monthlyRent));
    setEffectiveDate(earliestAllowedDate(flat));
    setReason("");
    setError("");
    setSaving(false);
  }, [open, flat.id, flat.monthlyRent]);

  if (!open) return null;

  async function submit(event) {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await api(`/landlord/rooms/${flat.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          monthlyRent: Number(monthlyRent),
          rentEffectiveDate: effectiveDate,
          rentReason: reason.trim() || undefined
        })
      });
      await onUpdated(result);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rent-update-title">
      <div className="modal-panel rent-update-modal">
        <div className="modal-header">
          <div><span className="eyebrow">{flat.name}</span><h2 id="rent-update-title">Update Monthly Rent</h2></div>
          <button className="icon-close" type="button" onClick={onClose} aria-label="Close" disabled={saving}><X size={20} /></button>
        </div>
        {error && <div className="alert" role="alert">{error}</div>}
        <form className="room-form" onSubmit={submit}>
          <p>Current monthly rent: <strong>₹{Number(flat.monthlyRent).toLocaleString("en-IN")}</strong>. The new rent applies to billing months beginning on or after the effective date; completed bills remain unchanged.</p>
          <label>New monthly rent (₹)
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={monthlyRent}
              onChange={(event) => setMonthlyRent(event.target.value)}
              required
            />
          </label>
          <label>Effective date
            <input type="date" min={earliestAllowedDate(flat)} value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} required />
          </label>
          <label>Reason / note (optional)
            <textarea maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <button className="primary-button" type="submit" disabled={saving || !monthlyRent || Number(monthlyRent) <= 0}>
            {saving && <LoaderCircle className="loading-spinner" size={16} />}
            {saving ? "Saving..." : "Save Rent Update"}
          </button>
        </form>
      </div>
    </div>
  );
}
