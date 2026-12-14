import { useEffect, useState } from "react";
import { Check, Package, Printer, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";

const money = (value) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value) => new Date(value).toLocaleDateString("en-IN");

export default function RentalHistory() {
  const [history, setHistory] = useState({ items: [], rentals: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [savingId, setSavingId] = useState(null);

  async function load() {
    setError("");
    try {
      setHistory(await api("/rental-items/mine"));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function decide(requestId, action) {
    if (action === "REJECT" && !window.confirm("Reject this rental request? The payment is simulated; no money will be moved.")) return;
    setError("");
    setMessage("");
    setSavingId(requestId);
    try {
      const result = await api(`/rental-requests/${requestId}/decision`, {
        method: "PATCH",
        body: JSON.stringify({ action })
      });
      await load();
      setMessage(result.message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingId(null);
    }
  }

  async function toggleItem(item) {
    setError("");
    setSavingId(item.id);
    try {
      await api(`/rental-items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !item.isActive })
      });
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingId(null);
    }
  }

  async function completeRental(requestId) {
    setError("");
    setSavingId(requestId);
    try {
      await api(`/rental-requests/${requestId}/complete`, { method: "PATCH", body: JSON.stringify({}) });
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSavingId(null);
    }
  }

  return (
    <main className="dashboard rental-history-page">
      <div className="dashboard-heading">
        <div><span className="eyebrow">Rentals & items</span><h1>My rental history</h1></div>
        <div className="report-actions">
          <Link className="primary-button" to="/items/new"><Package size={17} /> List an item</Link>
          <button className="secondary-button print-report-button" type="button" onClick={() => window.print()}><Printer size={16} /> Print history</button>
        </div>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {message && <div className="success" role="status">{message}</div>}
      {loading && <p className="empty-state">Loading your rental history…</p>}

      <section className="rental-history-section print-report-section">
        <div className="section-heading"><div><h2>Items I listed</h2><p>Owner requests, decisions, and listing availability.</p></div></div>
        <div className="rental-history-list">
          {history.items.map((item) => (
            <article className="rental-history-card" key={item.id}>
              <div className="rental-history-card-heading">
                {item.photos[0] && <img src={item.photos[0].url} alt="" loading="lazy" />}
                <div><span className="eyebrow">{item.category} · {item.city}</span><h3>{item.title}</h3><p>{money(item.price)} / {item.billingUnit.toLowerCase()}</p></div>
                <span className={`status-pill ${item.isActive ? "paid" : "unpaid"}`}>{item.isActive ? "Published" : "Hidden"}</span>
              </div>
              <p>{item.description}</p>
              <p><b>Terms:</b> {item.terms}</p>
              <div className="member-actions no-print">
                <Link className="secondary-button" to={`/rental-items/${item.id}`}>View listing</Link>
                <button className="secondary-button" type="button" disabled={savingId !== null} onClick={() => toggleItem(item)}>
                  {savingId === item.id ? "Saving…" : item.isActive ? "Unpublish item" : "Publish item"}
                </button>
              </div>
              <h4>Rental requests ({item.requests.length})</h4>
              {item.requests.map((request) => (
                <div className="rental-request-history-row" key={request.id}>
                  <div>
                    <b>{request.renter.fullName}</b>
                    <span>{request.renter.email} · {request.renter.phone}</span>
                    <span>{date(request.startDate)} – {date(request.endDate)} · {money(request.totalAmount)}</span>
                    <small>Simulated payment reference: {request.paymentReference}</small>
                  </div>
                  <span className={`status-pill ${request.status === "APPROVED" || request.status === "COMPLETED" ? "paid" : request.status === "REJECTED" ? "overdue" : "unpaid"}`}>{request.status.replaceAll("_", " ")}</span>
                  {request.status === "PENDING_OWNER_APPROVAL" && (
                    <div className="member-actions no-print">
                      <button className="approve-button" type="button" disabled={savingId !== null} onClick={() => decide(request.id, "APPROVE")}><Check size={15} /> Approve</button>
                      <button className="reject-button" type="button" disabled={savingId !== null} onClick={() => decide(request.id, "REJECT")}><X size={15} /> Reject</button>
                    </div>
                  )}
                  {request.status === "APPROVED" && new Date(request.endDate) <= new Date() && (
                    <button className="secondary-button no-print" type="button" disabled={savingId !== null} onClick={() => completeRental(request.id)}>Mark completed</button>
                  )}
                </div>
              ))}
              {!item.requests.length && <p className="empty-state">No rental requests for this item yet.</p>}
            </article>
          ))}
          {!loading && history.items.length === 0 && <p className="empty-state">You have not listed any rental items.</p>}
        </div>
      </section>

      <section className="rental-history-section print-report-section">
        <div className="section-heading"><div><h2>Items I rented</h2><p>All submitted requests, payment references, and owner decisions.</p></div></div>
        <div className="rental-history-list">
          {history.rentals.map((rental) => (
            <article className="rental-history-card renter-history-card" key={rental.id}>
              <div className="rental-history-card-heading">
                {rental.item.photos[0] && <img src={rental.item.photos[0].url} alt="" loading="lazy" />}
                <div><span className="eyebrow">{rental.item.category} · {rental.item.city}</span><h3>{rental.item.title}</h3><p>Owner: {rental.owner.fullName}</p></div>
                <span className={`status-pill ${rental.status === "APPROVED" || rental.status === "COMPLETED" ? "paid" : rental.status === "REJECTED" ? "overdue" : "unpaid"}`}>{rental.status.replaceAll("_", " ")}</span>
              </div>
              <div className="rental-request-history-row">
                <div>
                  <span>{date(rental.startDate)} – {date(rental.endDate)}</span>
                  <span>{rental.billingUnits} billing unit(s) · Total {money(rental.totalAmount)}</span>
                  <span>Payment reference: {rental.paymentReference}</span>
                  <small>Simulated payment only; no real charge is processed.</small>
                </div>
                <Link className="secondary-button no-print" to={`/rental-items/${rental.item.id}`}>View item</Link>
                {rental.status === "APPROVED" && new Date(rental.endDate) <= new Date() && (
                  <button className="secondary-button no-print" type="button" disabled={savingId !== null} onClick={() => completeRental(rental.id)}>Mark completed</button>
                )}
              </div>
            </article>
          ))}
          {!loading && history.rentals.length === 0 && <p className="empty-state">You have not requested to rent any items.</p>}
        </div>
      </section>
    </main>
  );
}
