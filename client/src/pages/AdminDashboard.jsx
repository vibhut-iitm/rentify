import { useEffect, useState } from "react";
import { Building2, Check, ExternalLink, Home, Package, Printer, Users, Wallet, X } from "lucide-react";
import { api, apiUrl } from "../api";
import { useNavigate } from "react-router-dom";

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);
  const [summary, setSummary] = useState(null);
  const [detailView, setDetailView] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function load() {
    try {
      const [summaryResponse, requestsResponse] = await Promise.all([
        api("/admin/dashboard-summary"),
        api("/admin/kyc-requests")
      ]);
      setSummary(summaryResponse);
      setRequests(requestsResponse.requests);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  useEffect(() => { load(); }, []);

  async function openDetails(section, title) {
    setDetailView({ section, title, items: [], loading: true, error: "" });
    try {
      const response = await api(`/admin/dashboard-details?section=${section}`);
      setDetailView((current) => current?.section === section
        ? { ...current, items: response.items, loading: false }
        : current);
    } catch (requestError) {
      setDetailView((current) => current?.section === section
        ? { ...current, loading: false, error: requestError.message }
        : current);
    }
  }

  async function decide(userId, action) {
    setError("");
    setMessage("");
    try {
      await api(`/admin/kyc-requests/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ action })
      });
      setMessage(`KYC request ${action === "APPROVE" ? "approved" : "rejected"}.`);
      await load();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  const money = (amount) => `₹${Number(amount || 0).toLocaleString("en-IN")}`;
  const date = (value) => value ? new Date(value).toLocaleDateString("en-IN") : "—";

  return (
    <main className={`dashboard admin-dashboard${detailView ? " has-report" : ""}`}>
      <div className="dashboard-heading">
        <div><span className="eyebrow">Platform administration</span><h1>Admin Dashboard</h1></div>
      </div>
      {error && <div className="alert">{error}</div>}
      {message && <div className="success">{message}</div>}
      <section className="metric-grid admin-metrics" aria-label="Platform totals">
        <button className="admin-metric-card" type="button" onClick={() => navigate("/admin/landlords")}>
          <Users /><span>Landlord Accounts</span><strong>{summary ? summary.totalLandlordAccounts.toLocaleString("en-IN") : "—"}</strong><small>View landlords and properties</small>
        </button>
        <button className="admin-metric-card" type="button" onClick={() => navigate("/admin/landlords")}>
          <Home /><span>Property Listings</span><strong>{summary ? summary.totalListings.toLocaleString("en-IN") : "—"}</strong><small>View all listed properties</small>
        </button>
        <button className="admin-metric-card" type="button" onClick={() => openDetails("tenants", "Tenant Accounts")}>
          <Users /><span>Tenant Accounts</span><strong>{summary ? summary.totalTenantAccounts.toLocaleString("en-IN") : "—"}</strong><small>View tenant account details</small>
        </button>
        <button className="admin-metric-card" type="button" onClick={() => openDetails("rooms", "All Rooms Created")}>
          <Building2 /><span>Total Rooms Created</span><strong>{summary ? summary.totalRoomsCreated.toLocaleString("en-IN") : "—"}</strong><small>View room details</small>
        </button>
        <button className="admin-metric-card" type="button" onClick={() => openDetails("members", "Confirmed Permanent Members")}>
          <Users /><span>Unique Members</span><strong>{summary ? summary.totalConfirmedMembers.toLocaleString("en-IN") : "—"}</strong><small>Each account counted once across flats</small>
        </button>
        <button className="admin-metric-card" type="button" onClick={() => openDetails("paid", "Bills Already Paid")}>
          <Wallet /><span>Bills Already Paid</span><strong>{summary ? `${summary.totalPaidBills.count.toLocaleString("en-IN")} · ${money(summary.totalPaidBills.amount)}` : "—"}</strong><small>View paid bills</small>
        </button>
        <button className="admin-metric-card" type="button" onClick={() => openDetails("pending", "Pending and Overdue Bills")}>
          <Wallet /><span>Bills Pending</span><strong>{summary ? `${summary.totalPendingBills.count.toLocaleString("en-IN")} · ${money(summary.totalPendingBills.amount)}` : "—"}</strong><small>View outstanding bills</small>
        </button>
        <button className="admin-metric-card" type="button" onClick={() => navigate("/admin/rentals")}>
          <Package /><span>Rental Items & Requests</span><strong>{summary ? `${summary.totalRentalItems.toLocaleString("en-IN")} · ${summary.totalRentalRequests.toLocaleString("en-IN")}` : "—"}</strong><small>Print full item and renter history</small>
        </button>
      </section>
      <div className="section-heading admin-kyc-heading">
        <div><h2>KYC review</h2><p>Review identity requests here with your platform admin account.</p></div>
        <span>{requests.length} pending</span>
      </div>
      <section className="kyc-request-list">
        {requests.map((request) => (
          <article className="kyc-request-card" key={request.id}>
            <div className="kyc-request-header">
              <div><h2>{request.fullName}</h2><p>{request.email} · {request.phone}</p></div>
              <span className="status-pill unpaid">Pending</span>
            </div>
            <dl>
              <div><dt>Document type</dt><dd>{request.kycDocType || "Not specified"}</dd></div>
              <div><dt>Document number</dt><dd>{request.kycDocNumber || "Not provided"}</dd></div>
              <div><dt>Submitted</dt><dd>{new Date(request.updatedAt).toLocaleString("en-IN")}</dd></div>
            </dl>
            <a className="document-link" href={apiUrl(`/admin/kyc-requests/${request.id}/document`)} target="_blank" rel="noreferrer">
              View submitted document <ExternalLink size={15} />
            </a>
            <div className="member-actions">
              <button className="approve-button" type="button" onClick={() => decide(request.id, "APPROVE")}><Check size={16} /> Verify identity</button>
              <button className="reject-button" type="button" onClick={() => decide(request.id, "REJECT")}><X size={16} /> Reject</button>
            </div>
          </article>
        ))}
        {!requests.length && <p className="empty-state">No KYC requests are waiting for review.</p>}
      </section>
      {detailView && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="admin-detail-title">
          <section className="modal-panel admin-details-modal">
            <div className="modal-header">
              <div><span className="eyebrow">Live platform records</span><h2 id="admin-detail-title">{detailView.title}</h2></div>
              <div className="admin-modal-actions">
                <button className="secondary-button print-report-button" type="button" disabled={detailView.loading || Boolean(detailView.error)} onClick={() => window.print()}><Printer size={16} /> Print report</button>
                <button className="icon-close" type="button" onClick={() => setDetailView(null)} aria-label="Close details"><X size={20} /></button>
              </div>
            </div>
            {detailView.loading && <p className="empty-state">Loading current records…</p>}
            {detailView.error && <div className="alert">{detailView.error}</div>}
            {!detailView.loading && !detailView.error && !detailView.items.length && <p className="empty-state">No matching records found.</p>}

            {detailView.section === "rooms" && detailView.items.length > 0 && (
              <div className="admin-detail-list">
                {detailView.items.map((room) => (
                  <article className="admin-detail-card" key={room.id}>
                    <div className="admin-detail-card-heading"><h3>{room.propertyTitle} · {room.flatName}</h3><span className="bhk-pill">{room.bhkSize || "Flat"}</span></div>
                    <p>{room.address}, {room.city}</p>
                    <div className="admin-detail-facts">
                      <span><small>Landlord</small><b>{room.landlordName}</b></span>
                      <span><small>Landlord contact</small><b>{room.landlordEmail} · {room.landlordPhone}</b></span>
                      <span><small>Floor / BHK / Furnishing</small><b>{room.floor || "—"} · {room.bhkSize || "—"} · {room.furnishing || "—"}</b></span>
                      <span><small>Area / Capacity</small><b>{room.areaSqFt ? `${room.areaSqFt} sq ft` : "—"} · {room.capacity}</b></span>
                      <span><small>Monthly rent</small><b>{money(room.monthlyRent)}</b></span>
                      <span><small>Security deposit</small><b>{money(room.securityDeposit)}</b></span>
                      <span><small>Late-fee policy</small><b>{money(room.dailyLateFee)}/day · {room.gracePeriodDays} grace days</b></span>
                      <span><small>Permanent members</small><b>{room.confirmedMembers}</b></span>
                      <span><small>Pending join requests</small><b>{room.pendingRequests}</b></span>
                      <span><small>Marketplace</small><b>{room.isPublishedToMarketplace ? "Published" : "Private"}</b></span>
                      <span className="admin-flat-wide"><small>Amenities</small><b>{Array.isArray(room.amenities) && room.amenities.length ? room.amenities.join(", ") : "Not specified"}</b></span>
                      <span className="admin-flat-wide"><small>Flat notes</small><b>{room.notes || "No notes"}</b></span>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {detailView.section === "members" && detailView.items.length > 0 && (
              <div className="admin-detail-list">
                {detailView.items.map((member) => (
                  <article className="admin-detail-card" key={member.id}>
                    <div className="admin-detail-card-heading"><h3>{member.fullName}</h3><span className="status-pill paid">Unique member</span></div>
                    <p>{member.email} · {member.phone}</p>
                    <div className="admin-detail-facts">
                      <span><small>Unique user ID</small><b>{member.id}</b></span>
                      <span><small>Confirmed flats</small><b>{member.flats.length}</b></span>
                      <span><small>Total paid</small><b>{money(member.totalPaid)}</b></span>
                      <span><small>Outstanding bills</small><b>{member.pendingBillCount}</b></span>
                    </div>
                    <div className="admin-member-flat-list">
                      {member.flats.map((flat, index) => (
                        <section className="admin-tenant-membership" key={`${member.id}-${flat.propertyTitle}-${flat.flatName}-${index}`}>
                          <div className="admin-detail-card-heading">
                            <h4>{flat.propertyTitle} · {flat.flatName}</h4>
                            <span className="status-pill paid">{flat.role === "FLAT_ADMIN" ? "Flat Admin" : "Permanent Member"}</span>
                          </div>
                          <p>{flat.address}, {flat.city}</p>
                          <div className="admin-detail-facts">
                            <span><small>Floor / BHK</small><b>{flat.floor || "—"} · {flat.bhkSize || "—"}</b></span>
                            <span><small>Area / furnishing</small><b>{flat.areaSqFt ? `${flat.areaSqFt} sq ft` : "—"} · {flat.furnishing || "—"}</b></span>
                            <span><small>Landlord</small><b>{flat.landlord.fullName} · {flat.landlord.email} · {flat.landlord.phone}</b></span>
                            <span><small>Monthly rent</small><b>{money(flat.monthlyRent)}</b></span>
                            <span><small>Joined</small><b>{date(flat.joinedAt)}</b></span>
                            <span><small>Paid / outstanding</small><b>{money(flat.totalPaid)} / {flat.pendingBillCount}</b></span>
                          </div>
                        </section>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            )}

            {detailView.section === "tenants" && detailView.items.length > 0 && (
              <div className="admin-detail-list">
                {detailView.items.map((tenant) => (
                  <article className="admin-detail-card" key={tenant.id}>
                    <div className="admin-detail-card-heading">
                      <h3>{tenant.fullName}</h3>
                      <span className={`status-pill ${tenant.kycStatus === "VERIFIED" ? "paid" : "unpaid"}`}>{tenant.kycStatus}</span>
                    </div>
                    <p>{tenant.email} · {tenant.phone} · @{tenant.username}</p>
                    <div className="admin-detail-facts">
                      <span><small>Account created</small><b>{date(tenant.createdAt)}</b></span>
                      <span><small>Property memberships</small><b>{tenant.memberships.length}</b></span>
                    </div>
                    {tenant.memberships.map((membership, index) => (
                      <section className="admin-tenant-membership" key={`${tenant.id}-${index}`}>
                        <div className="admin-detail-card-heading">
                          <h4>{membership.propertyTitle} · {membership.flat?.name || "No flat assigned"}</h4>
                          <span className={`status-pill ${membership.status === "APPROVED" ? "paid" : "unpaid"}`}>{membership.status}</span>
                        </div>
                        <p>{membership.address}, {membership.city} · {membership.pincode || "No PIN"}</p>
                        <div className="admin-detail-facts">
                          <span><small>Landlord</small><b>{membership.landlord.fullName}</b></span>
                          <span><small>Landlord contact</small><b>{membership.landlord.email} · {membership.landlord.phone}</b></span>
                          <span><small>Member role / joined</small><b>{membership.role} · {date(membership.joinedAt)}</b></span>
                          {membership.flat && (
                            <>
                              <span><small>Floor / BHK</small><b>{membership.flat.floor || "—"} · {membership.flat.bhkSize || "—"}</b></span>
                              <span><small>Area / furnishing / capacity</small><b>{membership.flat.areaSqFt ? `${membership.flat.areaSqFt} sq ft` : "—"} · {membership.flat.furnishing || "—"} · {membership.flat.capacity}</b></span>
                              <span><small>Rent / security deposit</small><b>{money(membership.flat.monthlyRent)} / {money(membership.flat.securityDeposit)}</b></span>
                              <span><small>Late fee policy</small><b>{money(membership.flat.dailyLateFee)}/day · {membership.flat.gracePeriodDays} grace days</b></span>
                              <span><small>Marketplace</small><b>{membership.flat.isPublishedToMarketplace ? "Published" : "Private"}</b></span>
                              <span className="admin-flat-wide"><small>Amenities</small><b>{Array.isArray(membership.flat.amenities) && membership.flat.amenities.length ? membership.flat.amenities.join(", ") : "Not specified"}</b></span>
                              <span className="admin-flat-wide"><small>Flat notes</small><b>{membership.flat.notes || "No notes"}</b></span>
                            </>
                          )}
                        </div>
                      </section>
                    ))}
                    {!tenant.memberships.length && <p className="empty-state">No property or room memberships.</p>}
                  </article>
                ))}
              </div>
            )}

            {(detailView.section === "paid" || detailView.section === "pending") && detailView.items.length > 0 && (
              <div className="admin-bill-table-wrap">
                <table className="admin-bill-table">
                  <thead><tr><th>Status</th><th>Member</th><th>Flat / Property</th><th>Bill</th><th>Base + late fee</th><th>Total</th><th>{detailView.section === "paid" ? "Paid" : "Due"}</th><th>Reference</th></tr></thead>
                  <tbody>
                    {detailView.items.map((bill) => (
                      <tr key={bill.id}>
                        <td><span className={`status-pill ${bill.status === "PAID" ? "paid" : "overdue"}`}>{bill.status}</span></td>
                        <td>{bill.memberName}<small>{bill.memberEmail}</small></td>
                        <td>{bill.propertyTitle} · {bill.flatName}<small>{bill.address}, {bill.city}</small></td>
                        <td>{bill.billType}<small>{bill.billingMonth}</small></td>
                        <td>{money(bill.baseAmount)}{bill.lateFeeAccrued > 0 && <small>+ {money(bill.lateFeeAccrued)} late fee</small>}</td>
                        <td><strong>{money(bill.totalAmount)}</strong></td>
                        <td>{date(detailView.section === "paid" ? bill.paidAt : bill.dueDate)}{detailView.section === "pending" && bill.paymentSubmittedAt && <small>Submitted {new Date(bill.paymentSubmittedAt).toLocaleString("en-IN")}</small>}</td>
                        <td>{bill.receiptRef || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
