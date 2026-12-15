import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Building2, Copy, Plus, Users, Wallet } from "lucide-react";
import { api, downloadFile } from "../api";
import CreateRoomModal from "../components/CreateRoomModal";
import FlatBillingModal from "../components/FlatBillingModal";
import RentUpdateModal from "../components/RentUpdateModal";
import FlatSplitEditor from "../components/FlatSplitEditor";

export default function LandlordDashboard() {
  const [summary, setSummary] = useState(null);
  const [properties, setProperties] = useState([]);
  const [paymentVerifications, setPaymentVerifications] = useState([]);
  const [processingVerification, setProcessingVerification] = useState(null);
  const [processingMembership, setProcessingMembership] = useState(null);
  const membershipDecisionLock = useRef(false);
  const [selectedProperty, setSelectedProperty] = useState(null);
  const [selectedFlat, setSelectedFlat] = useState(null);
  const [flatDetails, setFlatDetails] = useState(null);
  const [ledgerMember, setLedgerMember] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [flatToEdit, setFlatToEdit] = useState(null);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const [billingModal, setBillingModal] = useState(null);
  const [rentUpdateOpen, setRentUpdateOpen] = useState(false);
  const [rentTargetFlat, setRentTargetFlat] = useState(null);
  const [rentPickerOpen, setRentPickerOpen] = useState(false);
  const [rentPickerFlatId, setRentPickerFlatId] = useState("");
  const [billingMessage, setBillingMessage] = useState("");
  const [error, setError] = useState("");
  const rentableFlats = properties.flatMap((property) =>
    property.flats.map((flat) => ({ ...flat, propertyTitle: property.title }))
  );

  async function load() {
    try {
      const [summaryResponse, roomsResponse, verificationResponse] = await Promise.all([
        api("/landlord/dashboard-summary"),
        api("/landlord/rooms"),
        api("/landlord/payment-verifications")
      ]);
      setSummary(summaryResponse);
      setProperties(roomsResponse.properties);
      setPaymentVerifications(verificationResponse.invoices);
      if (selectedProperty) {
        setSelectedProperty(roomsResponse.properties.find((property) => property.id === selectedProperty.id) || null);
      }
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  useEffect(() => { load(); }, []);

  async function openFlat(flat) {
    setSelectedFlat(flat);
    setBillingMessage("");
    try {
      setFlatDetails(await api(`/landlord/flats/${flat.id}/members`));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function decide(membershipId, action) {
    if (membershipDecisionLock.current) return;
    membershipDecisionLock.current = true;
    setProcessingMembership(membershipId);
    try {
      await api(`/landlord/memberships/${membershipId}/decision`, {
        method: "PATCH",
        body: JSON.stringify({ action })
      });
      await openFlat(selectedFlat);
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      membershipDecisionLock.current = false;
      setProcessingMembership(null);
    }
  }

  async function openLedger(member) {
    setLedgerMember(member);
    try {
      setLedger(await api(`/landlord/flats/${selectedFlat.id}/members/${member.userId}/bills`));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function changeMemberRole(member) {
    const role = member.role === "FLAT_ADMIN" ? "TENANT" : "FLAT_ADMIN";
    try {
      await api(`/landlord/flats/${selectedFlat.id}/members/${member.id}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role })
      });
      await openFlat(selectedFlat);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function downloadReceipt(bill) {
    try {
      await downloadFile(`/bills/${bill.id}/receipt.pdf`, `Rentify-Receipt-${bill.receiptRef}.pdf`);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  function openCreateRoom() {
    setFlatToEdit(null);
    setModalOpen(true);
  }

  function openRentUpdate(flat) {
    setRentTargetFlat(flat);
    setRentUpdateOpen(true);
  }

  function openRentPicker() {
    if (rentableFlats.length === 1) {
      openRentUpdate(rentableFlats[0]);
      return;
    }
    setRentPickerFlatId(rentableFlats[0]?.id || "");
    setRentPickerOpen(true);
  }

  function continueRentUpdate() {
    const flat = rentableFlats.find((item) => item.id === rentPickerFlatId);
    if (!flat) return;
    setRentPickerOpen(false);
    openRentUpdate(flat);
  }

  function copyCode(code) {
    navigator.clipboard?.writeText(code);
  }

  async function refreshAfterBilling(result) {
    setBillingModal(null);
    setBillingMessage(result.message);
    await Promise.all([load(), selectedFlat ? openFlat(selectedFlat) : Promise.resolve()]);
  }

  async function refreshAfterRentUpdate(result) {
    const updatedFlat = rentTargetFlat;
    const shouldReopenFlat = Boolean(flatDetails && updatedFlat);
    setRentUpdateOpen(false);
    setRentTargetFlat(null);
    if (result.rentRevision) {
      const currentMonthStart = `${new Date().toISOString().slice(0, 7)}-01`;
      const effectiveDate = String(result.rentRevision.effectiveDate).slice(0, 10);
      setBillingMessage(effectiveDate <= currentMonthStart
        ? `Monthly rent updated to ₹${Number(result.rentRevision.newRent).toLocaleString("en-IN")}. Completed bills were not changed.`
        : `Rent of ₹${Number(result.rentRevision.newRent).toLocaleString("en-IN")} is scheduled from ${new Date(`${effectiveDate}T00:00:00`).toLocaleDateString("en-IN")}.`);
    } else {
      setBillingMessage("Monthly rent saved.");
    }
    await Promise.all([load(), shouldReopenFlat ? openFlat(updatedFlat) : Promise.resolve()]);
  }

  async function decidePayment(invoice, action) {
    if (action === "REJECT" && !window.confirm("Reject this submitted invoice? No real funds were moved, and the tenant can submit again.")) return;
    setError("");
    setProcessingVerification(invoice.key);
    try {
      const result = await api(`/landlord/payment-verifications/${invoice.bills[0].id}`, {
        method: "PATCH",
        body: JSON.stringify({ action })
      });
      setBillingMessage(result.message);
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setProcessingVerification(null);
    }
  }

  return (
    <main className="dashboard hierarchy-dashboard">
      <div className="dashboard-heading">
        <div><span className="eyebrow">Landlord portal</span><h1>Property overview</h1></div>
        <div className="dashboard-heading-actions">
          <button className="secondary-button" type="button" onClick={openRentPicker} disabled={!rentableFlats.length} title={!rentableFlats.length ? "Create a flat first" : "Update a flat's monthly rent"}>
            <Wallet size={16} /> Update Rent
          </button>
          <button className="primary-button" type="button" onClick={openCreateRoom}><Plus size={18} /> Create Room / Flat</button>
        </div>
      </div>
      {error && <div className="alert">{error}</div>}
      {billingMessage && <div className="success">{billingMessage}</div>}

      <div className="metric-grid hierarchy-stats">
        <article><Building2 /><span>Total Rooms Created</span><strong>{summary?.totalRoomsCreated || 0}</strong></article>
        <article><Users /><span>Unique Members</span><strong>{summary?.totalConfirmedMembers || 0}</strong></article>
        <article><Wallet /><span>Bills Already Paid</span><strong>{summary?.totalPaidBills.count || 0} · ₹{(summary?.totalPaidBills.amount || 0).toLocaleString("en-IN")}</strong></article>
        <article><Wallet /><span>Bills Pending</span><strong>{summary?.totalPendingBills.count || 0} · ₹{(summary?.totalPendingBills.amount || 0).toLocaleString("en-IN")}</strong></article>
      </div>

      <section className="member-section payment-verification-section">
        <div className="section-heading">
          <div><span className="eyebrow">Payment review</span><h2>Payments awaiting verification</h2></div>
          <span className="count-pill">{paymentVerifications.length}</span>
        </div>
        <div className="member-grid">
          {paymentVerifications.map((invoice) => (
            <article className="member-card payment-verification-card" key={invoice.key}>
              <span className="status-pill unpaid">Awaiting verification</span>
              <h3>{invoice.member.fullName} · {invoice.flatName}</h3>
              <p>{invoice.propertyName} · {invoice.city} · {invoice.billingMonth}</p>
              <p>{invoice.member.email} · {invoice.member.phone}</p>
              <div className="billing-share-list">
                {invoice.bills.map((bill) => (
                  <span key={bill.id}>{bill.billType}<strong>₹{bill.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong></span>
                ))}
              </div>
              <strong className="verification-total">Invoice total ₹{invoice.totalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>
              <small>Submitted {new Date(invoice.submittedAt).toLocaleString("en-IN")}</small>
              <div className="member-actions">
                <button className="approve-button" type="button" disabled={processingVerification !== null} onClick={() => decidePayment(invoice, "APPROVE")}>
                  {processingVerification === invoice.key ? "Saving..." : "Verify payment"}
                </button>
                <button className="reject-button" type="button" disabled={processingVerification !== null} onClick={() => decidePayment(invoice, "REJECT")}>Reject</button>
              </div>
            </article>
          ))}
          {!paymentVerifications.length && <p className="empty-state">No payments are waiting for verification.</p>}
        </div>
      </section>

      {flatDetails ? (
        <section className="drill-panel">
          <button className="back-button" type="button" onClick={() => { setFlatDetails(null); setSelectedFlat(null); }}><ArrowLeft size={16} /> Back to flats</button>
          <div className="flat-summary">
            <div className="flat-summary-heading">
              <div><span className="eyebrow">Flat details</span><h2>{flatDetails.flat.name}</h2></div>
              <div className="flat-billing-actions">
              <button className="secondary-button" type="button" onClick={() => { setFlatToEdit(flatDetails.flat); setModalOpen(true); }}>Edit Flat</button>
              <button className="secondary-button" type="button" onClick={() => openRentUpdate(flatDetails.flat)}>Update Rent</button>
              <button className="secondary-button" type="button" onClick={() => setSplitEditorOpen(true)}>Configure Split Rules</button>
                <button className="primary-button" type="button" onClick={() => setBillingModal(true)}>Create Monthly Invoice</button>
              </div>
            </div>
            <div className="flat-facts">
              <span><small>Floor</small><b>{flatDetails.flat.floor || "Not set"}</b></span>
              <span><small>Configuration</small><b>{flatDetails.flat.bhkSize || "Not set"}</b></span>
              <span><small>Monthly Rent</small><b>₹{flatDetails.flat.monthlyRent.toLocaleString("en-IN")}</b></span>
              <span><small>Late Fee Policy</small><b>₹{flatDetails.flat.dailyLateFee}/day after {flatDetails.flat.gracePeriodDays} grace days</b></span>
              <span><small>Latest Meter (kWh)</small><b>{flatDetails.flat.latestMeterReading?.currentReading ?? "No reading"}</b></span>
              <span><small>Room Code</small><button type="button" onClick={() => copyCode(flatDetails.flat.roomCode)}><b>{flatDetails.flat.roomCode}</b><Copy size={14} /></button></span>
            </div>
          </div>

          <section className="member-section rent-history-section">
            <div className="section-heading"><h2>Rent Revision History</h2><span className="count-pill">{flatDetails.flat.rentRevisions.length}</span></div>
            {flatDetails.flat.rentRevisions.length ? (
              <div className="rent-history-table-wrap">
                <table className="rent-history-table">
                  <thead><tr><th>Effective date</th><th>Previous rent</th><th>New rent</th><th>Reason / note</th><th>Updated by</th></tr></thead>
                  <tbody>
                    {flatDetails.flat.rentRevisions.map((revision) => (
                      <tr key={revision.id}>
                        <td>{new Date(revision.effectiveDate).toLocaleDateString("en-IN")}</td>
                        <td>₹{revision.previousRent.toLocaleString("en-IN")}</td>
                        <td>₹{revision.newRent.toLocaleString("en-IN")}</td>
                        <td>{revision.reason || "—"}</td>
                        <td>{revision.changedBy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="empty-state">No rent revisions have been recorded.</p>}
          </section>

          <section className="member-section">
            <div className="section-heading"><h2>Pending Join Requests</h2><span className="count-pill">{flatDetails.pendingRequests.length}</span></div>
            <div className="member-grid">
              {flatDetails.pendingRequests.map((member) => (
                <article className="member-card" key={member.id}>
                  <h3>{member.fullName}</h3><p>{member.email}</p><p>{member.phone}</p>
                  <small>Requested {new Date(member.requestedAt).toLocaleString("en-IN")}</small>
                  <div className="member-actions">
                    <button type="button" className="approve-button" disabled={processingMembership !== null} onClick={() => decide(member.id, "APPROVE")}>
                      {processingMembership === member.id ? "Saving..." : "Approve — Make Permanent"}
                    </button>
                    <button type="button" className="reject-button" disabled={processingMembership !== null} onClick={() => decide(member.id, "REJECT")}>Reject</button>
                  </div>
                </article>
              ))}
              {!flatDetails.pendingRequests.length && <p className="empty-state">No pending join requests.</p>}
            </div>
          </section>

          <section className="member-section">
            <div className="section-heading"><h2>Confirmed Permanent Members</h2><span className="count-pill">{flatDetails.confirmedMembers.length}</span></div>
            <div className="member-grid">
              {flatDetails.confirmedMembers.map((member) => (
                <article className="member-card" key={member.id}>
                  <span className="status-pill paid">Permanent Member</span>
                  {member.role === "FLAT_ADMIN" && <span className="status-pill admin-role">Flat Admin</span>}
                  <h3>{member.fullName}</h3><p>{member.email}</p>
                  <div className="member-summary"><span><small>Total paid</small><b>₹{member.totalPaid.toLocaleString("en-IN")}</b></span><span><small>Pending bills</small><b>{member.pendingBillCount}</b></span></div>
                  {member.joinedAt && <small>Joined {new Date(member.joinedAt).toLocaleDateString("en-IN")}</small>}
                  <div className="member-actions">
                    <button className="approve-button" type="button" onClick={() => openLedger(member)}>View payment ledger</button>
                    <button className="secondary-button" type="button" onClick={() => changeMemberRole(member)}>{member.role === "FLAT_ADMIN" ? "Remove Flat Admin" : "Make Flat Admin"}</button>
                  </div>
                </article>
              ))}
              {!flatDetails.confirmedMembers.length && <p className="empty-state">No confirmed members yet.</p>}
            </div>
          </section>
        </section>
      ) : selectedProperty ? (
        <section className="drill-panel">
          <button className="back-button" type="button" onClick={() => setSelectedProperty(null)}><ArrowLeft size={16} /> Back to properties</button>
          <div className="section-heading"><div><span className="eyebrow">Inside property</span><h2>{selectedProperty.title}</h2></div><button className="primary-button" type="button" onClick={openCreateRoom}><Plus size={16} /> Add Flat</button></div>
          <div className="flat-grid">
            {selectedProperty.flats.map((flat) => (
              <article className="flat-card-entry" key={flat.id}>
                <button className="flat-card" type="button" onClick={() => openFlat(flat)}>
                  {flat.photoUrl && <img className="flat-card-photo" src={flat.photoUrl} alt={flat.name} loading="lazy" />}
                  <div className="flat-card-heading"><h3>{flat.name}</h3><span className="bhk-pill">{flat.bhkSize}</span></div>
                  <p>{flat.floor} · {flat.furnishing || "Furnishing not set"}</p>
                  <div className="flat-card-money"><span>Monthly Rent</span><strong>₹{flat.monthlyRent.toLocaleString("en-IN")}</strong></div>
                  <span className="late-fee-badge">Late Fee: ₹{flat.dailyLateFee}/day after {flat.gracePeriodDays} days</span>
                  <div className="room-code-row"><span>{flat.roomCode}</span><span>Open details</span></div>
                  <div className="flat-badges"><span>{flat.pendingRequests} Pending</span><span>{flat.confirmedMembers} Confirmed</span><span>Unlimited capacity</span></div>
                </button>
                <div className="flat-card-actions">
                  <button className="secondary-button" type="button" onClick={() => openRentUpdate(flat)}>Update Rent</button>
                  <button className="secondary-button" type="button" onClick={() => copyCode(flat.roomCode)}><Copy size={14} /> Copy Code</button>
                </div>
              </article>
            ))}
            {!selectedProperty.flats.length && <p className="empty-state">No flats in this property yet.</p>}
          </div>
        </section>
      ) : (
        <section className="drill-panel">
          <div className="section-heading"><h2>Properties / Room Groups</h2><span>{properties.length} properties</span></div>
          <div className="property-grid">
            {properties.map((property) => (
              <button className="property-card" type="button" key={property.id} onClick={() => setSelectedProperty(property)}>
                <Building2 size={28} /><h3>{property.title}</h3><p>{property.address}</p>
                <div className="property-meta"><span><b>{property.totalFlats}</b><small>Flats</small></span><span><b>{property.totalMembers}</b><small>Unique Members</small></span></div>
              </button>
            ))}
            {!properties.length && <p className="empty-state">Create a room or flat to start a property group.</p>}
          </div>
        </section>
      )}

      <CreateRoomModal
        open={modalOpen}
        onClose={() => { setModalOpen(false); setFlatToEdit(null); }}
        properties={properties}
        flatToEdit={flatToEdit}
        onCreated={async () => { await load(); if (selectedFlat) await openFlat(selectedFlat); }}
      />

      {ledgerMember && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel ledger-modal">
            <div className="modal-header"><div><span className="eyebrow">Member payment ledger</span><h2>{ledgerMember.fullName}</h2></div><button className="icon-close" type="button" onClick={() => { setLedgerMember(null); setLedger(null); }}>×</button></div>
            {ledger && (
              <>
                <h3>Already Paid Bills</h3>
                <div className="ledger-table">
                  {ledger.paidBills.map((bill) => (
                    <div className="ledger-row" key={bill.id}><span>{bill.date ? new Date(bill.date).toLocaleDateString("en-IN") : "—"}<small>{bill.month}</small></span><b>{bill.billType}</b><span><strong>₹{bill.amount.toLocaleString("en-IN")}</strong>{bill.lateFeeAccrued > 0 && <small>₹{bill.baseAmount} + ₹{bill.lateFeeAccrued} late fee</small>}</span><span><small>{bill.receiptRef}</small><em>PAID</em><button className="receipt-button" type="button" onClick={() => downloadReceipt(bill)}>Download Receipt (PDF)</button></span></div>
                  ))}
                  {!ledger.paidBills.length && <p className="empty-state">No paid bills.</p>}
                </div>
                <h3>Pending Bills</h3>
                <div className="ledger-table">
                  {ledger.pendingBills.map((bill) => (
                    <div className="ledger-row" key={bill.id}><span>{bill.month}</span><b>{bill.billType}</b><span><strong>₹{bill.amount.toLocaleString("en-IN")}</strong>{bill.lateFeeAccrued > 0 && <small>₹{bill.baseAmount} + ₹{bill.lateFeeAccrued} late fee</small>}</span><em className="pending-em">{bill.status}</em></div>
                  ))}
                  {!ledger.pendingBills.length && <p className="empty-state">No pending bills.</p>}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {flatDetails && (
        <FlatBillingModal
          open={Boolean(billingModal)}
          flat={flatDetails.flat}
          members={flatDetails.confirmedMembers}
          onClose={() => setBillingModal(null)}
          onCreated={refreshAfterBilling}
        />
      )}
      {(rentTargetFlat || flatDetails) && (
        <RentUpdateModal
          open={rentUpdateOpen}
          flat={rentTargetFlat || flatDetails.flat}
          onClose={() => { setRentUpdateOpen(false); setRentTargetFlat(null); }}
          onUpdated={refreshAfterRentUpdate}
        />
      )}
      {rentPickerOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rent-picker-title">
          <div className="modal-panel rent-update-modal">
            <div className="modal-header">
              <div><span className="eyebrow">Landlord tools</span><h2 id="rent-picker-title">Choose a flat</h2></div>
              <button className="icon-close" type="button" onClick={() => setRentPickerOpen(false)} aria-label="Close">×</button>
            </div>
            <form className="room-form" onSubmit={(event) => { event.preventDefault(); continueRentUpdate(); }}>
              <label>Flat to update
                <select value={rentPickerFlatId} onChange={(event) => setRentPickerFlatId(event.target.value)} required>
                  {rentableFlats.map((flat) => (
                    <option value={flat.id} key={flat.id}>
                      {flat.propertyTitle} · {flat.name} · {flat.floor} · ₹{flat.monthlyRent.toLocaleString("en-IN")}
                    </option>
                  ))}
                </select>
              </label>
              <button className="primary-button" type="submit" disabled={!rentPickerFlatId}>Continue to Update Rent</button>
            </form>
          </div>
        </div>
      )}
      {splitEditorOpen && flatDetails && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel split-modal">
            <button className="icon-close split-close" type="button" onClick={() => setSplitEditorOpen(false)} aria-label="Close split rules">×</button>
            <FlatSplitEditor
              flat={{ ...flatDetails.flat, propertyTitle: selectedProperty?.title, confirmedMembers: flatDetails.confirmedMembers }}
              onSaved={() => openFlat(selectedFlat)}
            />
          </div>
        </div>
      )}
    </main>
  );
}
