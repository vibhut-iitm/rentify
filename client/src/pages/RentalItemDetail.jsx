import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, MapPin, ShieldCheck } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";

function dateInput(offsetDays) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function quote(item, startDate, endDate) {
  if (!startDate || !endDate) return { days: 0, units: 0, total: 0 };
  const days = Math.ceil((new Date(`${endDate}T00:00:00.000Z`).getTime() - new Date(`${startDate}T00:00:00.000Z`).getTime()) / 86400000);
  const unitSize = item.billingUnit === "WEEK" ? 7 : item.billingUnit === "MONTH" ? 30 : 1;
  const units = days > 0 ? Math.ceil(days / unitSize) : 0;
  return { days, units, total: units * Number(item.price) };
}

const unitLabel = (unit) => unit === "WEEK" ? "week" : unit === "MONTH" ? "month (30 days)" : "day";

export default function RentalItemDetail({ user }) {
  const { itemId } = useParams();
  const navigate = useNavigate();
  const [item, setItem] = useState(null);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [startDate, setStartDate] = useState(dateInput(1));
  const [endDate, setEndDate] = useState(dateInput(2));
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    api(`/rental-items/${itemId}`)
      .then((result) => { if (active) setItem(result.item); })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [itemId]);

  const estimate = useMemo(() => item ? quote(item, startDate, endDate) : null, [item, startDate, endDate]);
  const ownsItem = user?.id && item?.ownerId === user.id;

  async function submitRequest(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!user) {
      navigate("/login");
      return;
    }
    if (user.kycStatus !== "VERIFIED") {
      setError("Complete identity verification before renting an item.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await api(`/rental-items/${item.id}/requests`, {
        method: "POST",
        body: JSON.stringify({ startDate, endDate })
      });
      setMessage(result.message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="dashboard rental-detail-page">
      <Link className="back-button" to="/"><ArrowLeft size={16} /> Back to marketplace</Link>
      {error && !item && <div className="alert" role="alert">{error}</div>}
      {!item ? (
        !error && <p className="empty-state">Loading item…</p>
      ) : (
        <div className="rental-detail-layout">
          <section className="rental-detail-gallery">
            {item.photos.length > 0 ? (
              <>
                <img className="rental-detail-photo" src={item.photos[photoIndex].url} alt={`${item.title} photo ${photoIndex + 1}`} />
                {item.photos.length > 1 && (
                  <div className="rental-gallery-controls">
                    <button className="secondary-button" type="button" aria-label="Previous photo" onClick={() => setPhotoIndex((photoIndex + item.photos.length - 1) % item.photos.length)}><ArrowLeft size={17} /></button>
                    <span>{photoIndex + 1} / {item.photos.length}</span>
                    <button className="secondary-button" type="button" aria-label="Next photo" onClick={() => setPhotoIndex((photoIndex + 1) % item.photos.length)}><ArrowRight size={17} /></button>
                  </div>
                )}
              </>
            ) : <div className="rental-detail-photo rental-photo-empty">No photos</div>}
          </section>
          <section className="rental-detail-card">
            <span className="eyebrow">{item.category}</span>
            <h1>{item.title}</h1>
            <p className="rental-location"><MapPin size={16} /> {item.city} · {item.address}</p>
            <p className="rental-detail-price">₹{Number(item.price).toLocaleString("en-IN")} <small>/ {unitLabel(item.billingUnit)}</small></p>
            <p>{item.description}</p>
            <div className="rental-owner"><ShieldCheck size={17} /> Listed by {item.owner?.fullName || item.ownerName}</div>
            <section className="rental-terms">
              <h2>Owner terms</h2>
              <p>{item.terms}</p>
            </section>
            {error && <div className="alert" role="alert">{error}</div>}
            {message && <div className="success" role="status">{message}</div>}
            {ownsItem ? (
              <p className="approval-message">This is your listing. Manage it and review requests in <Link to="/my-rentals">My Rentals</Link>.</p>
            ) : (
              <form className="rental-request-form" onSubmit={submitRequest}>
                <h2><CalendarDays size={18} /> Request rental dates</h2>
                <div className="form-grid">
                  <label>Start date
                    <input type="date" min={dateInput(1)} value={startDate} onChange={(event) => setStartDate(event.target.value)} required />
                  </label>
                  <label>End date (exclusive)
                    <input type="date" min={startDate} value={endDate} onChange={(event) => setEndDate(event.target.value)} required />
                  </label>
                </div>
                {estimate && <p className="rental-estimate">{estimate.days > 0 ? `${estimate.days} days · ${estimate.units} billing unit${estimate.units === 1 ? "" : "s"}` : "Choose a valid date range"}<strong>₹{estimate.total.toLocaleString("en-IN")}</strong></p>}
                <p className="helper">Payment is simulated before owner approval. No real money is charged; the owner must approve to confirm the rental.</p>
                <button className="primary-button" type="submit" disabled={submitting || estimate?.days <= 0}>
                  {submitting ? "Submitting…" : user ? "Submit simulated payment request" : "Sign in to rent"}
                </button>
              </form>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
