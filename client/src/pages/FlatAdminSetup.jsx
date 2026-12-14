import { useEffect, useState } from "react";
import { api } from "../api";
import FlatSplitEditor from "../components/FlatSplitEditor";

export default function FlatAdminSetup() {
  const [flats, setFlats] = useState([]);
  const [selectedFlatId, setSelectedFlatId] = useState("");
  const [error, setError] = useState("");

  async function load() {
    try {
      const result = await api("/flat-admin/flats");
      setFlats(result.flats);
      setSelectedFlatId((current) => result.flats.some((flat) => flat.id === current) ? current : result.flats[0]?.id || "");
      setError("");
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  useEffect(() => { load(); }, []);

  const selectedFlat = flats.find((flat) => flat.id === selectedFlatId);
  return (
    <main className="dashboard narrow">
      <div className="dashboard-heading">
        <div><span className="eyebrow">Flat admin workspace</span><h1>Configure member splits</h1></div>
      </div>
      {error && <div className="alert">{error}</div>}
      {flats.length > 0 && (
        <label className="flat-selector">Choose a flat
          <select value={selectedFlatId} onChange={(event) => setSelectedFlatId(event.target.value)}>
            {flats.map((flat) => <option value={flat.id} key={flat.id}>{flat.propertyTitle} · {flat.name}</option>)}
          </select>
        </label>
      )}
      {selectedFlat ? <FlatSplitEditor flat={selectedFlat} onSaved={load} /> : !error && (
        <section className="panel"><p className="empty-state">No flats are assigned to your flat-admin workspace.</p></section>
      )}
    </main>
  );
}
