import { useEffect, useRef, useState } from "react";
import { Building2, CheckCircle2, CreditCard, Download, FileText, LoaderCircle, Send, ShieldCheck } from "lucide-react";
import { api, downloadFile } from "../api";

function groupBillsByMonth(bills) {
  const grouped = new Map();
  for (const bill of bills) {
    if (!grouped.has(bill.month)) grouped.set(bill.month, []);
    grouped.get(bill.month).push(bill);
  }
  return [...grouped.entries()].map(([month, monthBills]) => ({
    month,
    bills: monthBills,
    meterReading: monthBills.find((bill) => bill.meterReading)?.meterReading || null,
    total: monthBills.reduce((sum, bill) => sum + bill.amount, 0),
    status: monthBills.every((bill) => bill.status === "PAID")
      ? "PAID"
      : monthBills.some((bill) => bill.status === "AWAITING_VERIFICATION")
        ? "AWAITING_VERIFICATION"
        : monthBills.some((bill) => bill.status === "OVERDUE")
          ? "OVERDUE"
          : "PENDING"
  }));
}

export default function TenantDashboard({ user, onKycSubmitted }) {
  if (user?.kycStatus !== "VERIFIED") {
    return <KycVerification user={user} onKycSubmitted={onKycSubmitted} />;
  }
  return <TenantRooms />;
}

function KycVerification({ user, onKycSubmitted }) {
  const [docType, setDocType] = useState("GOVT_ID");
  const [docNumber, setDocNumber] = useState("");
  const [document, setDocument] = useState(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const body = new FormData();
      body.append("docType", docType);
      body.append("docNumber", docNumber);
      body.append("document", document);
      const result = await api("/auth/kyc-verify", { method: "POST", body });
      setSubmitted(true);
      if (typeof onKycSubmitted === "function") onKycSubmitted(result.kycStatus);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="dashboard narrow">
      <section className="kyc-card">
        <div className="kyc-icon"><ShieldCheck size={26} /></div>
        <span className="eyebrow">Identity verification</span>
        <h1>KYC verification is required</h1>
        {user?.kycStatus === "PENDING" || submitted ? (
          <div className="kyc-pending">
            <p>Your identity document has been submitted and is waiting for manual administrator review.</p>
            <span className="status-pill unpaid">Pending review</span>
          </div>
        ) : (
          <>
            <p>Submit an identity document. You can join rooms after an administrator reviews and verifies it.</p>
            {error && <div className="alert">{error}</div>}
            <form className="kyc-form" onSubmit={submit}>
              <label>Document type
                <select value={docType} onChange={(event) => setDocType(event.target.value)}>
                  <option value="GOVT_ID">Government ID</option>
                  <option value="PASSPORT">Passport</option>
                  <option value="DRIVING_LICENSE">Driving licence</option>
                </select>
              </label>
              <label>Document number
                <input value={docNumber} onChange={(event) => setDocNumber(event.target.value)} minLength={4} required />
              </label>
              <label>Upload document (JPG, PNG, or PDF; max 5 MB)
                <input type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" onChange={(event) => setDocument(event.target.files?.[0] || null)} required />
              </label>
              <button className="primary-button" type="submit" disabled={submitting || !document}>
                {submitting ? "Submitting..." : "Submit for verification"}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}

function TenantRooms() {
  const [roomCode, setRoomCode] = useState("");
  const [rooms, setRooms] = useState([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [payingBillId, setPayingBillId] = useState(null);
  const [joining, setJoining] = useState(false);
  const joinLock = useRef(false);

  async function load() {
    try {
      setRooms((await api("/tenant/my-rooms")).rooms);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  useEffect(() => { load(); }, []);

  async function joinRoom(event) {
    event.preventDefault();
    if (joinLock.current) return;
    joinLock.current = true;
    setJoining(true);
    setError("");
    setMessage("");
    try {
      const response = await api("/tenant/join-room", {
        method: "POST",
        body: JSON.stringify({ roomCode })
      });
      setMessage(response.message);
      setRoomCode("");
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      joinLock.current = false;
      setJoining(false);
    }
  }

  async function payBill(room, bill) {
    const amount = Number(bill.total).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (!window.confirm(`Submit the simulated monthly payment of ₹${amount} for ${bill.month}? The landlord must verify it.`)) return;
    setError("");
    setMessage("");
    setPayingBillId(bill.bills[0].id);
    try {
      const result = await api(`/tenant/bills/${bill.bills[0].id}/pay`, { method: "POST", body: JSON.stringify({}) });
      const updatedBills = new Map(result.bills.map((updatedBill) => [updatedBill.id, updatedBill]));
      setRooms((current) => current.map((item) => item.membershipId !== room.membershipId ? item : {
        ...item,
        bills: item.bills.map((currentBill) => !updatedBills.has(currentBill.id) ? currentBill : {
          ...currentBill,
          ...updatedBills.get(currentBill.id),
          month: bill.month,
          amount: updatedBills.get(currentBill.id).totalAmount
        })
      }));
      setMessage(result.message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setPayingBillId(null);
    }
  }

  async function downloadReceipt(bill) {
    setError("");
    try {
      await downloadFile(`/bills/${bill.id}/receipt.pdf`, `Rentify-Receipt-${bill.receiptRef}.pdf`);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function downloadInvoice(bill) {
    setError("");
    try {
      await downloadFile(`/bills/${bill.bills[0].id}/invoice.pdf`, `Rentify-Invoice-${bill.month}.pdf`);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <main className="dashboard tenant-hierarchy">
      <div className="dashboard-heading"><div><span className="eyebrow">Tenant workspace</span><h1>My Rooms & Bills</h1></div></div>
      {error && <div className="alert">{error}</div>}
      {message && <div className="success">{message}</div>}

      <section className="join-room-card">
        <div><span className="eyebrow">Join by code</span><h2>Enter Landlord Room Code</h2><p>Use the code copied from your landlord or property card.</p></div>
        <form onSubmit={joinRoom}>
          <input value={roomCode} onChange={(event) => setRoomCode(event.target.value)} placeholder="RNT-4829" required />
          <button className="primary-button" type="submit" disabled={joining}><Send size={16} /> {joining ? "Sending..." : "Send Join Request"}</button>
        </form>
      </section>

      <section className="tenant-room-grid">
        {rooms.map((room) => (
          <article className="tenant-room-card" key={room.membershipId}>
            <div className="tenant-room-header">
              <div className="room-icon"><Building2 size={24} /></div>
              <span className={`status-pill ${room.status === "APPROVED" ? "paid" : "overdue"}`}>{room.badge}</span>
            </div>
            <h2>{room.flat.name}</h2>
            <p>{room.flat.propertyTitle} · {room.flat.floor} · {room.flat.bhkSize}</p>
            <div className="tenant-rent"><span>Monthly Rent</span><strong>₹{room.flat.monthlyRent.toLocaleString("en-IN")}</strong></div>

            {room.status === "APPROVED" && room.isPermanent ? (
              <div className="tenant-bills">
                <h3>Monthly invoices</h3>
                {groupBillsByMonth(room.bills).map((invoice) => {
                  const submittedAt = invoice.bills.find((bill) => bill.paymentSubmittedAt)?.paymentSubmittedAt;
                  const dueDate = invoice.bills[0]?.dueDate;
                  return (
                  <div className="tenant-bill-row monthly-invoice-row" key={invoice.month}>
                    <div className="monthly-invoice-details">
                      <b>{invoice.month} invoice</b>
                      {dueDate && <small>Due {new Date(dueDate).toLocaleDateString("en-IN")}</small>}
                      {invoice.bills.map((bill) => (
                        <small key={bill.id}>{bill.billType}: ₹{bill.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}{bill.lateFeeAccrued > 0 ? ` (includes ₹${bill.lateFeeAccrued.toLocaleString("en-IN")} late fee)` : ""}</small>
                      ))}
                      {invoice.meterReading && (
                        <>
                          <small>Flat rent: ₹{invoice.meterReading.rentAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</small>
                          <small>Meter: {invoice.meterReading.previousReading.toLocaleString("en-IN")} → {invoice.meterReading.currentReading.toLocaleString("en-IN")} = {invoice.meterReading.unitsConsumed.toLocaleString("en-IN")} units</small>
                          <small>Electricity: {invoice.meterReading.unitsConsumed.toLocaleString("en-IN")} × ₹{invoice.meterReading.ratePerUnit.toLocaleString("en-IN")} = ₹{invoice.meterReading.electricityAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</small>
                        </>
                      )}
                      {submittedAt && invoice.status === "AWAITING_VERIFICATION" && <small>Submitted {new Date(submittedAt).toLocaleString("en-IN")}</small>}
                      {invoice.bills[0]?.receiptRef && <small>Receipt: {invoice.bills[0].receiptRef}</small>}
                      {invoice.status === "PAID" && invoice.bills[0]?.paidAt && <small>Verified {new Date(invoice.bills[0].paidAt).toLocaleString("en-IN")}</small>}
                    </div>
                    <strong>₹{invoice.total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</strong>
                    <div className="tenant-bill-actions">
                      <span className={`status-pill ${invoice.status === "PAID" ? "paid" : invoice.status === "OVERDUE" ? "overdue" : "unpaid"}`}>
                        {invoice.status === "PAID" && <CheckCircle2 size={14} />}
                        {invoice.status === "AWAITING_VERIFICATION" ? "AWAITING VERIFICATION" : invoice.status}
                      </span>
                      <button className="receipt-button" type="button" onClick={() => downloadInvoice(invoice)}><FileText size={14} /> Invoice</button>
                      {invoice.status === "PAID" ? (
                        <button className="receipt-button" type="button" onClick={() => downloadReceipt(invoice.bills[0])}><Download size={14} /> Receipt</button>
                      ) : invoice.status === "PENDING" || invoice.status === "OVERDUE" ? (
                        <button
                          className="pay-small"
                          type="button"
                          disabled={payingBillId !== null}
                          onClick={() => payBill(room, invoice)}
                        >
                          {payingBillId === invoice.bills[0].id ? <LoaderCircle className="loading-spinner" size={14} /> : <CreditCard size={14} />}
                          {payingBillId === invoice.bills[0].id ? "Submitting..." : "Pay & submit"}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  );
                })}
                {!room.bills.length && <p className="empty-state">No bills assigned.</p>}
              </div>
            ) : room.status === "PENDING" ? (
              <p className="approval-message">Your request is awaiting landlord approval.</p>
            ) : (
              <p className="approval-message rejected">Your join request was rejected.</p>
            )}
          </article>
        ))}
        {!rooms.length && <p className="empty-state">No room requests or memberships yet.</p>}
      </section>
    </main>
  );
}
