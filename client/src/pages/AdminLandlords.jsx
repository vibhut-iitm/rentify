import { useEffect, useMemo, useState } from "react";
import { ArrowDownUp, Printer } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";

const sortOptions = [
  ["name", "Landlord name"],
  ["city", "City"],
  ["properties", "Property count"],
  ["rent", "Highest monthly rent"],
  ["createdAt", "Account date"]
];

export default function AdminLandlords() {
  const [landlords, setLandlords] = useState([]);
  const [sortBy, setSortBy] = useState("name");
  const [sortDirection, setSortDirection] = useState("asc");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deletingFlatId, setDeletingFlatId] = useState("");

  useEffect(() => {
    api("/admin/landlords")
      .then((response) => setLandlords(response.landlords))
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false));
  }, []);

  const visibleLandlords = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const filtered = landlords.filter((landlord) => {
      if (!needle) return true;
      const propertyText = landlord.listings.map((listing) =>
        [listing.title, listing.address, listing.city, ...listing.flats.map((flat) => `${flat.name} ${flat.bhkSize}`)].join(" ")
      ).join(" ");
      return `${landlord.fullName} ${landlord.email} ${landlord.phone} ${propertyText}`.toLocaleLowerCase().includes(needle);
    });

    return filtered.sort((left, right) => {
      let comparison = 0;
      if (sortBy === "name") comparison = left.fullName.localeCompare(right.fullName);
      if (sortBy === "city") comparison = (left.listings[0]?.city || "").localeCompare(right.listings[0]?.city || "");
      if (sortBy === "properties") comparison = left.listings.length - right.listings.length;
      if (sortBy === "rent") comparison = maxRent(left) - maxRent(right);
      if (sortBy === "createdAt") comparison = new Date(left.createdAt) - new Date(right.createdAt);
      return sortDirection === "asc" ? comparison : -comparison;
    });
  }, [landlords, query, sortBy, sortDirection]);

  function maxRent(landlord) {
    return landlord.listings.reduce((highest, listing) => Math.max(
      highest,
      ...listing.flats.map((flat) => flat.monthlyRent),
      listing.totalMonthlyRent
    ), 0);
  }

  async function deleteFlat(flat, listing) {
    const confirmed = window.confirm(
      `Permanently delete "${flat.name}" from ${listing.title}?\n\nIts linked room-member, meter-reading, and payment-ledger records will also be deleted. User accounts and transaction records will remain.`
    );
    if (!confirmed) return;

    setError("");
    setNotice("");
    setDeletingFlatId(flat.id);
    try {
      await api(`/admin/flats/${flat.id}`, { method: "DELETE" });
      setLandlords((current) => current.map((landlord) => ({
        ...landlord,
        listings: landlord.listings.map((item) => item.id === listing.id
          ? { ...item, flats: item.flats.filter((currentFlat) => currentFlat.id !== flat.id) }
          : item)
      })));
      setNotice(`${flat.name} was deleted.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDeletingFlatId("");
    }
  }

  const money = (amount) => `₹${Number(amount || 0).toLocaleString("en-IN")}`;
  const date = (value) => new Date(value).toLocaleDateString("en-IN");

  return (
    <main className="dashboard admin-landlords">
      <div className="dashboard-heading">
        <div><span className="eyebrow">Platform administration</span><h1>Landlords &amp; Properties</h1></div>
        <div className="admin-landlord-actions">
          <Link className="secondary-button" to="/admin">Admin Dashboard</Link>
          <button className="secondary-button" type="button" onClick={() => window.print()}><Printer size={16} /> Print</button>
        </div>
      </div>
      <p className="admin-landlords-intro">Review landlord contact and verification details alongside every property and flat they have added.</p>
      <div className="admin-landlord-toolbar">
        <label>
          <span>Search landlords and properties</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, email, city, flat..." />
        </label>
        <label>
          <span><ArrowDownUp size={15} /> Sort by</span>
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
            {sortOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <button className="secondary-button" type="button" onClick={() => setSortDirection((direction) => direction === "asc" ? "desc" : "asc")}>
          {sortDirection === "asc" ? "Ascending" : "Descending"}
        </button>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {notice && <div className="success" role="status">{notice}</div>}
      {loading && <p className="empty-state">Loading landlord and property details…</p>}
      {!loading && !error && !visibleLandlords.length && <p className="empty-state">No matching landlord accounts found.</p>}
      <section className="admin-landlord-list" aria-label="Landlord accounts and properties">
        {visibleLandlords.map((landlord) => (
          <article className="admin-landlord-card" key={landlord.id}>
            <header className="admin-landlord-header">
              <div>
                <h2>{landlord.fullName}</h2>
                <p>{landlord.email} · {landlord.phone}</p>
                <small>@{landlord.username} · Account created {date(landlord.createdAt)}</small>
              </div>
              <span className={`status-pill ${landlord.kycStatus === "VERIFIED" ? "paid" : "unpaid"}`}>{landlord.kycStatus}</span>
            </header>
            {!landlord.listings.length && <p className="empty-state">This landlord has not added any properties yet.</p>}
            {landlord.listings.map((listing) => (
              <section className="admin-property-card" key={listing.id}>
                <div className="admin-property-header">
                  <div><span className="eyebrow">{listing.category.replaceAll("_", " ")}</span><h3>{listing.title}</h3></div>
                  <span className={`status-pill ${listing.isPublicListed ? "paid" : "unpaid"}`}>{listing.isPublicListed ? "Public listing" : "Not public"}</span>
                </div>
                <p className="admin-property-description">{listing.description}</p>
                <div className="admin-property-facts">
                  <span><small>Address</small><b>{listing.address}, {listing.city} · {listing.pincode}</b></span>
                  <span><small>Floors / flats</small><b>{listing.totalFloors ?? "—"} floors · {listing.flats.length} flats</b></span>
                  <span><small>Total monthly rent</small><b>{money(listing.totalMonthlyRent)}</b></span>
                  <span><small>Security deposit</small><b>{money(listing.securityDeposit)}</b></span>
                  <span><small>Electricity / due day</small><b>{money(listing.electricityRate)}/unit · day {listing.dueDayOfMonth}</b></span>
                  <span><small>Late fee / split billing</small><b>{money(listing.dailyLateFeeAmount)}/day · {listing.isSplitConfigured ? "Configured" : "Not configured"}</b></span>
                </div>
                {listing.flats.map((flat) => (
                  <div className="admin-flat-details" key={flat.id}>
                    <div className="admin-property-header">
                      <h4>{flat.name}</h4>
                      <span className="bhk-pill">{flat.bhkSize || "Flat"}</span>
                    </div>
                    <div className="admin-property-facts">
                      <span><small>Floor / area</small><b>{flat.floor || "—"} · {flat.areaSqFt ? `${flat.areaSqFt} sq ft` : "Area not set"}</b></span>
                      <span><small>Furnishing / capacity</small><b>{flat.furnishing || "—"} · {flat.capacity}</b></span>
                      <span><small>Rent / deposit</small><b>{money(flat.monthlyRent)} / {money(flat.securityDeposit)}</b></span>
                      <span><small>Late fee policy</small><b>{money(flat.dailyLateFee)}/day · {flat.gracePeriodDays} grace days</b></span>
                      <span><small>Occupancy / pending requests</small><b>{flat.confirmedMembers} permanent · {flat.pendingRequests} pending</b></span>
                      <span><small>Marketplace</small><b>{flat.isPublishedToMarketplace ? "Published" : "Private"}</b></span>
                      <span className="admin-flat-wide"><small>Amenities</small><b>{Array.isArray(flat.amenities) && flat.amenities.length ? flat.amenities.join(", ") : "Not specified"}</b></span>
                      <span className="admin-flat-wide"><small>Flat notes</small><b>{flat.notes || "No notes"}</b></span>
                    </div>
                    <button
                      className="admin-flat-delete"
                      type="button"
                      disabled={Boolean(deletingFlatId)}
                      onClick={() => deleteFlat(flat, listing)}
                    >
                      {deletingFlatId === flat.id ? "Deleting…" : "Delete flat"}
                    </button>
                  </div>
                ))}
              </section>
            ))}
          </article>
        ))}
      </section>
    </main>
  );
}
