import { useEffect, useState } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";

const money = (value) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value) => new Date(value).toLocaleString("en-IN");

export default function AdminRentalReports() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/admin/rental-items")
      .then((result) => setItems(result.items))
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="dashboard admin-rental-reports">
      <div className="dashboard-heading">
        <div><Link className="back-button" to="/admin"><ArrowLeft size={16} /> Admin dashboard</Link><span className="eyebrow">Platform records</span><h1>Rental items & requests</h1></div>
        <button className="secondary-button print-report-button" type="button" disabled={loading || Boolean(error)} onClick={() => window.print()}><Printer size={16} /> Print full report</button>
      </div>
      <div className="admin-rental-summary">
        <span><small>Listed items</small><strong>{items.length}</strong></span>
        <span><small>Rental requests</small><strong>{items.reduce((sum, item) => sum + item.requests.length, 0)}</strong></span>
        <span><small>Active listings</small><strong>{items.filter((item) => item.isActive).length}</strong></span>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {loading && <p className="empty-state">Loading rental records…</p>}
      {!loading && !error && !items.length && <p className="empty-state">No rental items or requests have been recorded.</p>}
      <section className="admin-rental-records print-report-section">
        {items.map((item) => (
          <article className="admin-rental-record" key={item.id}>
            <header>
              <div><span className="eyebrow">{item.category} · {item.city}</span><h2>{item.title}</h2><p>{money(item.price)} / {item.billingUnit.toLowerCase()}</p></div>
              <span className={`status-pill ${item.isActive ? "paid" : "unpaid"}`}>{item.isActive ? "Published" : "Hidden"}</span>
            </header>
            <div className="admin-rental-photos">
              {item.photos.map((photo, index) => <img src={photo.url} alt={`${item.title} photo ${index + 1}`} key={photo.id} loading="lazy" />)}
            </div>
            <dl className="admin-rental-facts">
              <div><dt>Owner</dt><dd>{item.owner.fullName}</dd></div>
              <div><dt>Owner contact</dt><dd>{item.owner.email} · {item.owner.phone}</dd></div>
              <div><dt>Location</dt><dd>{item.address}, {item.city}</dd></div>
              <div><dt>Published</dt><dd>{date(item.createdAt)}</dd></div>
              <div className="admin-rental-wide"><dt>Description</dt><dd>{item.description}</dd></div>
              <div className="admin-rental-wide"><dt>Owner terms</dt><dd>{item.terms}</dd></div>
            </dl>
            <h3>Rental history ({item.requests.length})</h3>
            {item.requests.map((request) => (
              <div className="admin-rental-request" key={request.id}>
                <div>
                  <b>{request.renter.fullName}</b>
                  <span>{request.renter.email} · {request.renter.phone}</span>
                  <span>{date(request.startDate)} – {date(request.endDate)}</span>
                  <span>{request.billingUnits} billing unit(s) · {money(request.totalAmount)}</span>
                  <small>Submitted {date(request.paymentSubmittedAt)} · Ref {request.paymentReference}</small>
                  {request.ownerDecisionAt && <small>Owner decision {date(request.ownerDecisionAt)}</small>}
                </div>
                <span className={`status-pill ${request.status === "APPROVED" || request.status === "COMPLETED" ? "paid" : request.status === "REJECTED" ? "overdue" : "unpaid"}`}>{request.status.replaceAll("_", " ")}</span>
              </div>
            ))}
            {!item.requests.length && <p className="empty-state">No rental requests for this item.</p>}
          </article>
        ))}
      </section>
    </main>
  );
}
