import { useEffect, useState } from "react";
import { ArrowLeft, ImagePlus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";

const initialForm = {
  title: "",
  description: "",
  category: "",
  city: "",
  address: "",
  price: "",
  billingUnit: "DAY",
  terms: ""
};

export default function RentalItemForm() {
  const [form, setForm] = useState(initialForm);
  const [photos, setPhotos] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  useEffect(() => () => photos.forEach(({ url }) => URL.revokeObjectURL(url)), [photos]);

  function updateField(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  function selectPhotos(event) {
    const selected = Array.from(event.target.files || []);
    setError("");
    if (selected.length > 5) {
      setPhotos((current) => {
        current.forEach(({ url }) => URL.revokeObjectURL(url));
        return [];
      });
      setError("Choose no more than 5 photos.");
      event.target.value = "";
      return;
    }
    const invalid = selected.find((file) =>
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024
    );
    if (invalid) {
      setPhotos((current) => {
        current.forEach(({ url }) => URL.revokeObjectURL(url));
        return [];
      });
      setError("Each photo must be JPG, PNG, or WebP and no larger than 2 MB.");
      event.target.value = "";
      return;
    }
    const nextPhotos = selected.map((file) => ({ file, url: URL.createObjectURL(file) }));
    setPhotos((current) => {
      current.forEach(({ url }) => URL.revokeObjectURL(url));
      return nextPhotos;
    });
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (photos.length < 1 || photos.length > 5) {
      setError("Add between 1 and 5 photos.");
      return;
    }
    setSaving(true);
    try {
      const body = new FormData();
      Object.entries(form).forEach(([key, value]) => body.append(key, value));
      photos.forEach(({ file }) => body.append("photos", file));
      const result = await api("/rental-items", { method: "POST", body });
      navigate(`/rental-items/${result.item.id}`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="dashboard rental-form-page">
      <Link className="back-button" to="/"><ArrowLeft size={16} /> Back to marketplace</Link>
      <section className="rental-form-card">
        <span className="eyebrow">Share something useful</span>
        <h1>List an item for rent</h1>
        <p>Set the rental period and price clearly. Renters submit a simulated payment request, then you approve or reject it.</p>
        {error && <div className="alert" role="alert">{error}</div>}
        <form className="rental-item-form" onSubmit={submit}>
          <div className="form-grid">
            <label>Item name
              <input name="title" value={form.title} onChange={updateField} minLength="3" maxLength="120" required />
            </label>
            <label>Category
              <input name="category" value={form.category} onChange={updateField} placeholder="Camera, furniture, vehicle…" maxLength="80" required />
            </label>
            <label>City
              <input name="city" value={form.city} onChange={updateField} maxLength="80" required />
            </label>
            <label>Location / address
              <input name="address" value={form.address} onChange={updateField} maxLength="250" required />
            </label>
            <label>Rental price (₹)
              <input name="price" type="number" value={form.price} onChange={updateField} min="0.01" step="0.01" required />
            </label>
            <label>Price applies per
              <select name="billingUnit" value={form.billingUnit} onChange={updateField}>
                <option value="DAY">Day</option>
                <option value="WEEK">Week</option>
                <option value="MONTH">Month (30 days)</option>
              </select>
            </label>
          </div>
          <label>Description
            <textarea name="description" value={form.description} onChange={updateField} minLength="10" maxLength="10000" rows="4" required />
          </label>
          <label>Owner terms and conditions
            <textarea name="terms" value={form.terms} onChange={updateField} minLength="3" maxLength="5000" rows="3" placeholder="Pickup, care, deposit, return condition…" required />
          </label>
          <label className="rental-photo-input">
            <span><ImagePlus size={19} /> Photos (1–5, up to 2 MB each)</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={selectPhotos} required />
          </label>
          {photos.length > 0 && (
            <div className="rental-photo-preview">
              {photos.map(({ file: photo, url }) => (
                <figure key={`${photo.name}-${photo.lastModified}`}>
                  <img src={url} alt={photo.name} />
                  <figcaption>{photo.name}</figcaption>
                </figure>
              ))}
            </div>
          )}
          <button className="primary-button" type="submit" disabled={saving || photos.length < 1}>
            {saving ? "Publishing…" : "Publish item"}
          </button>
        </form>
      </section>
    </main>
  );
}
