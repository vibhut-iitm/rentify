import { useEffect, useState } from "react";
import { ArrowRight, BadgeCheck, Building2, MapPin } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";

const cityOptions = ["Prayagraj", "Lucknow", "Varanasi", "Kanpur", "Noida", "Delhi"];
const furnishingOptions = ["Unfurnished", "Semi-Furnished", "Fully Furnished"];
const categories = [
  { title: "All", filters: {} },
  { title: "1 BHK", filters: { bhkSize: "1 BHK" } },
  { title: "2 BHK", filters: { bhkSize: "2 BHK" } },
  { title: "3 BHK", filters: { bhkSize: "3 BHK" } },
  { title: "Shared / PG", filters: { bhkSize: "Shared" } },
  { title: "Fully Furnished", filters: { furnishing: "Fully Furnished" } }
];

export default function MarketplaceHome() {
  const [listings, setListings] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = searchParams.toString();

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const result = await api(`/marketplace/listings${query ? `?${query}` : ""}`);
        if (active) setListings(result.listings);
      } catch (requestError) {
        if (active) setError(requestError.message);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  function updateFilter(key, value) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  }

  function setCategory(filters) {
    const next = new URLSearchParams(searchParams);
    next.delete("bhkSize");
    next.delete("furnishing");
    Object.entries(filters).forEach(([key, value]) => next.set(key, value));
    setSearchParams(next, { replace: true });
  }

  return (
    <main className="marketplace">
      <section className="hero">
        <div>
          <span className="eyebrow">Verified rentals near you</span>
          <h1>Find a home that fits your life.</h1>
          <p>Explore live flats and rooms from landlords, compare clear monthly costs, and learn how to apply.</p>
          <button className="primary-button" type="button" onClick={() => document.getElementById("marketplace-listings")?.scrollIntoView({ behavior: "smooth" })}>
            Explore listings <ArrowRight size={17} />
          </button>
        </div>
        <div className="hero-visual">
          <img src="/images/rentify-home-hero.jpg" alt="Contemporary apartment homes" />
          <span>Live in a better space</span>
        </div>
      </section>

      <section className="section">
        <div className="section-heading"><h2>Find your next flat</h2>
          <button type="button" onClick={() => setSearchParams({}, { replace: true })}>Clear Filters</button>
        </div>
        <div className="marketplace-filters">
          <label>City
            <select value={searchParams.get("city") || ""} onChange={(event) => updateFilter("city", event.target.value)}>
              <option value="">All cities</option>
              {cityOptions.map((city) => <option key={city}>{city}</option>)}
            </select>
          </label>
          <label>BHK / category
            <select value={searchParams.get("bhkSize") || ""} onChange={(event) => updateFilter("bhkSize", event.target.value)}>
              <option value="">All</option>
              {["1 RK", "1 BHK", "2 BHK", "3 BHK", "4 BHK", "Studio", "Shared"].map((size) => <option key={size}>{size}</option>)}
            </select>
          </label>
          <label>Furnishing
            <select value={searchParams.get("furnishing") || ""} onChange={(event) => updateFilter("furnishing", event.target.value)}>
              <option value="">All</option>
              {furnishingOptions.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label>Maximum monthly rent (₹)
            <input type="number" min="0" placeholder="Any rent" value={searchParams.get("maxRent") || ""} onChange={(event) => updateFilter("maxRent", event.target.value)} />
          </label>
        </div>
        <div className="category-tiles">
          {categories.map(({ title, filters }) => (
            <button type="button" className="category-tile" key={title} onClick={() => setCategory(filters)}>{title}</button>
          ))}
        </div>
      </section>

      <section className="section" id="marketplace-listings">
        <div className="section-heading">
          <div><h2>Available flats and rooms</h2><p>{loading ? "Updating listings..." : `${listings.length} listing${listings.length === 1 ? "" : "s"} found`}</p></div>
        </div>
        {error && <div className="alert">{error}</div>}
        <div className="listing-grid">
          {listings.map((listing) => (
            <button className="listing-card listing-card-button" type="button" key={listing.id} onClick={() => navigate(`/listings/${listing.id}`)}>
              <div className="listing-image"><Building2 size={48} /></div>
              <div className="listing-body">
                <div className="listing-meta"><span>{listing.landlordVerified ? "Verified landlord" : "Landlord listing"}</span>{listing.landlordVerified && <BadgeCheck size={16} />}</div>
                <h3>{listing.propertyTitle} · {listing.flatName}</h3>
                <p><MapPin size={14} /> {listing.city} · {listing.floor}</p>
                <p>{listing.bhkSize} · {listing.furnishing || "Furnishing not specified"}</p>
                <b>₹{Number(listing.monthlyRent).toLocaleString("en-IN")} <small>/ month</small></b>
                <span className="listing-card-cta">View details <ArrowRight size={14} /></span>
              </div>
            </button>
          ))}
          {!loading && !listings.length && <p className="empty-state">No public flats match these filters.</p>}
        </div>
      </section>
    </main>
  );
}
