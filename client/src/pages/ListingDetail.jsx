import { useEffect, useState } from "react";
import { ArrowLeft, BadgeCheck, Building2, MapPin, Send } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";

export default function ListingDetail({ user }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [listing, setListing] = useState(null);
  const [roomCode, setRoomCode] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api(`/marketplace/flats/${id}`)
      .then((result) => { if (active) setListing(result.listing); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  async function submitJoinRequest(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      const result = await api("/tenant/join-room", {
        method: "POST",
        body: JSON.stringify({ roomCode })
      });
      setMessage(result.message);
      setRoomCode("");
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  if (loading) return <main className="dashboard"><p>Loading listing...</p></main>;
  if (!listing) {
    return <main className="dashboard"><button className="back-button" onClick={() => navigate(-1)}><ArrowLeft size={16} /> Back to search</button>{error && <div className="alert">{error}</div>}</main>;
  }
  const canJoin = user && !user.isLandlord && !user.isAdmin;

  return (
    <main className="dashboard listing-detail-page">
      <button className="back-button" type="button" onClick={() => navigate(-1)}><ArrowLeft size={16} /> Back to search</button>
      <section className="listing-detail-card">
        <div className="listing-detail-header">
          <div className="listing-detail-icon"><Building2 size={54} /></div>
          <div>
            <span className="listing-meta">{listing.landlordVerified ? <><BadgeCheck size={16} /> Verified landlord</> : "Landlord listing"}</span>
            <h1>{listing.propertyTitle} · {listing.flatName}</h1>
            <p><MapPin size={16} /> {listing.address.toLowerCase().includes(listing.city.toLowerCase()) ? listing.address : `${listing.address}, ${listing.city}`}</p>
            <b className="detail-rent">₹{Number(listing.monthlyRent).toLocaleString("en-IN")} <small>/ month</small></b>
          </div>
        </div>
        <div className="listing-detail-facts">
          <span><small>Floor</small><b>{listing.floor || "Not specified"}</b></span>
          <span><small>Configuration</small><b>{listing.bhkSize || "Not specified"}</b></span>
          <span><small>Furnishing</small><b>{listing.furnishing || "Not specified"}</b></span>
          <span><small>Area</small><b>{listing.areaSqFt ? `${listing.areaSqFt} sq. ft.` : "Not specified"}</b></span>
          <span><small>Security deposit</small><b>₹{Number(listing.securityDeposit).toLocaleString("en-IN")}</b></span>
          <span><small>Late-fee policy</small><b>₹{Number(listing.dailyLateFee).toLocaleString("en-IN")}/day after {listing.gracePeriodDays} grace days</b></span>
          <span><small>Landlord</small><b>{listing.landlordName}</b></span>
        </div>
        <section className="listing-detail-section">
          <h2>Amenities</h2>
          <div className="chip-list">
            {listing.amenities.length ? listing.amenities.map((amenity) => <span className="chip active" key={amenity}>{amenity}</span>) : <span className="helper">No amenities listed.</span>}
          </div>
        </section>
        {listing.notes && <section className="listing-detail-section"><h2>About this flat</h2><p>{listing.notes}</p></section>}
        <section className="listing-join-section">
          <div><span className="eyebrow">How to join / apply</span><h2>Request to join this flat</h2><p>Room codes are private and are shared by the landlord. Enter the code you received to send a join request.</p></div>
          {!user ? (
            <button className="primary-button" type="button" onClick={() => navigate("/login")}>Sign in as Tenant to Join</button>
          ) : !canJoin ? (
            <p className="helper">Sign in with a tenant account to request membership.</p>
          ) : user.kycStatus !== "VERIFIED" ? (
            <div><p className="helper">Tenant KYC verification is required before requesting membership.</p><Link className="primary-button" to="/tenant">Verify KYC</Link></div>
          ) : (
            <form onSubmit={submitJoinRequest}>
              <input value={roomCode} onChange={(event) => setRoomCode(event.target.value)} placeholder="Enter landlord's room code" required />
              <button className="primary-button" type="submit"><Send size={16} /> Send join request</button>
            </form>
          )}
        </section>
        {error && <div className="alert">{error}</div>}
        {message && <div className="success">{message}</div>}
      </section>
    </main>
  );
}
