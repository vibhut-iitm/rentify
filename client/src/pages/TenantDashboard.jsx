import { useEffect, useState } from "react";
import { Building2, CheckCircle2, CreditCard, LoaderCircle, Send, ShieldCheck } from "lucide-react";
import { api, downloadFile } from "../api";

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
    }
  }

  async function payBill(room, bill) {
    const amount = Number(bill.amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (!window.confirm(`Pay ₹${amount} for ${bill.billType} (${bill.month})?`)) return;
    setError("");
    setMessage("");
    setPayingBillId(bill.id);
    try {
      const result = await api(`/tenant/bills/${bill.id}/pay`, { method: "POST", body: JSON.stringify({}) });
      setRooms((current) => current.map((item) => item.membershipId !== room.membershipId ? item : {
        ...item,
        bills: item.bills.map((currentBill) => currentBill.id !== bill.id ? currentBill : {
          ...currentBill,
          ...result.bill,
          month: result.bill.billingMonth
        })
      }));
      setMessage(`Payment recorded. Receipt reference: ${result.receiptRef}`);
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

  return (
    <main className="dashboard tenant-hierarchy">
      <div className="dashboard-heading"><div><span className="eyebrow">Tenant workspace</span><h1>My Rooms & Bills</h1></div></div>
      {error && <div className="alert">{error}</div>}
      {message && <div className="success">{message}</div>}

      <section className="join-room-card">
        <div><span className="eyebrow">Join by code</span><h2>Enter Landlord Room Code</h2><p>Use the code copied from your landlord or property card.</p></div>
        <form onSubmit={joinRoom}>
          <input value={roomCode} onChange={(event) => setRoomCode(event.target.value)} placeholder="RNT-4829" required />
          <button className="primary-button" type="submit"><Send size={16} /> Send Join Request</button>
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
                <h3>Assigned Bills</h3>
                {room.bills.map((bill) => (
                  <div className="tenant-bill-row" key={bill.id}>
                    <span>
                      <b>{bill.billType}</b>
                      <small>{bill.month}{bill.dueDate ? ` · Due ${new Date(bill.dueDate).toLocaleDateString("en-IN")}` : ""}</small>
                      {bill.lateFeeAccrued > 0 && <small>₹{bill.baseAmount.toLocaleString("en-IN")} + ₹{bill.lateFeeAccrued.toLocaleString("en-IN")} late fee</small>}
                      {bill.receiptRef && <small>Receipt: {bill.receiptRef}</small>}
                      {bill.paidAt && <small>Paid {new Date(bill.paidAt).toLocaleString("en-IN")}</small>}
                    </span>
                    <strong>₹{bill.amount.toLocaleString("en-IN")}</strong>
                    {bill.status === "PAID" ? (
                      <div className="tenant-bill-actions">
                        <span className="status-pill paid"><CheckCircle2 size={14} /> PAID</span>
                        <button className="receipt-button" type="button" onClick={() => downloadReceipt(bill)}>Download Receipt (PDF)</button>
                      </div>
                    ) : bill.status === "PENDING" || bill.status === "OVERDUE" ? (
                      <button
                        className="pay-small"
                        type="button"
                        disabled={payingBillId !== null}
                        onClick={() => payBill(room, bill)}
                      >
                        {payingBillId === bill.id ? <LoaderCircle className="loading-spinner" size={14} /> : <CreditCard size={14} />}
                        {payingBillId === bill.id ? "Paying..." : "Pay"}
                      </button>
                    ) : (
                      <span className={`status-pill ${bill.status === "OVERDUE" ? "overdue" : "unpaid"}`}>{bill.status}</span>
                    )}
                  </div>
                ))}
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
