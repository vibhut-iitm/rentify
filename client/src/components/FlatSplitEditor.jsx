import { useEffect, useMemo, useState } from "react";
import { api } from "../api";

function initialShares(members, field) {
  const hasConfiguredShare = members.some((member) => member[field] !== null && member[field] !== undefined);
  if (hasConfiguredShare) {
    return Object.fromEntries(members.map((member) => [
      member.userId,
      member[field] === null || member[field] === undefined ? "0" : String(member[field])
    ]));
  }
  const baseCents = members.length ? Math.floor(10000 / members.length) : 0;
  const remainingCents = members.length ? 10000 - baseCents * members.length : 0;
  return Object.fromEntries(members.map((member, index) => [
    member.userId,
    ((baseCents + (index < remainingCents ? 1 : 0)) / 100).toFixed(2)
  ]));
}

function total(shares) {
  return Object.values(shares).reduce((sum, value) => sum + (Number(value) || 0), 0);
}

export default function FlatSplitEditor({ flat, onSaved }) {
  const members = flat.confirmedMembers || flat.members || [];
  const [rentShares, setRentShares] = useState({});
  const [utilityShares, setUtilityShares] = useState({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRentShares(initialShares(members, "rentSharePercent"));
    setUtilityShares(initialShares(members, "utilitySharePercent"));
    setMessage("");
    setError("");
  }, [flat.id, members]);

  const rentTotal = useMemo(() => total(rentShares), [rentShares]);
  const utilityTotal = useMemo(() => total(utilityShares), [utilityShares]);

  async function save(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (Math.round(rentTotal * 100) !== 10000 || Math.round(utilityTotal * 100) !== 10000) {
      setError("Rent and utility shares must each total exactly 100%.");
      return;
    }
    setSaving(true);
    try {
      const result = await api(`/landlord/flats/${flat.id}/splits`, {
        method: "POST",
        body: JSON.stringify({ rentShares, utilityShares })
      });
      setMessage(result.message);
      if (onSaved) await onSaved();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel split-editor" onSubmit={save}>
      <div className="section-heading"><div><span className="eyebrow">{flat.propertyTitle || "Flat"} · {flat.name}</span><h2>Member split rules</h2></div></div>
      {error && <div className="alert">{error}</div>}
      {message && <div className="success">{message}</div>}
      {members.length ? (
        <>
          <div className="split-editor-head"><span>Permanent member</span><span>Rent share</span><span>Utility share</span></div>
          <div className="allocator">
            {members.map((member) => (
              <div className="split-editor-row" key={member.id}>
                <b>{member.fullName}</b>
                <label><input type="number" min="0" max="100" step="0.01" value={rentShares[member.userId] ?? ""} onChange={(event) => setRentShares((current) => ({ ...current, [member.userId]: event.target.value }))} /><span>%</span></label>
                <label><input type="number" min="0" max="100" step="0.01" value={utilityShares[member.userId] ?? ""} onChange={(event) => setUtilityShares((current) => ({ ...current, [member.userId]: event.target.value }))} /><span>%</span></label>
              </div>
            ))}
          </div>
          <p className="helper">Rent: {rentTotal.toFixed(2)}% · Utilities: {utilityTotal.toFixed(2)}%. Both must total 100%.</p>
          <button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : "Save split rules"}</button>
        </>
      ) : <p className="empty-state">Approve permanent members before configuring split rules.</p>}
    </form>
  );
}
