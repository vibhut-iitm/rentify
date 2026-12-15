import { useEffect, useState } from "react";
import { ArrowRight, BadgeCheck, Building2, MapPin, Package } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";

const furnishingOptions = ["Unfurnished", "Semi-Furnished", "Fully Furnished"];
const categories = [
  { title: "All", filters: {} },
  { title: "1 BHK", filters: { bhkSize: "1 BHK" } },
  { title: "2 BHK", filters: { bhkSize: "2 BHK" } },
  { title: "3 BHK", filters: { bhkSize: "3 BHK" } },
  { title: "Shared / PG", filters: { bhkSize: "Shared" } },
  { title: "Fully Furnished", filters: { furnishing: "Fully Furnished" } }
];

export default function MarketplaceHome({ user }) {
  const [listings, setListings] = useState([]);
  const [items, setItems] = useState([]);
  const [cities, setCities] = useState([]);
  const [cityError, setCityError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = searchParams.toString();
  const listingType = searchParams.get("type") || "all";

  useEffect(() => {
    let active = true;
    api("/marketplace/cities")
      .then(({ cities: availableCities }) => {
        if (active) setCities(availableCities);
      })
      .catch((requestError) => {
        if (active) setCityError(requestError.message);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const city = searchParams.get("city") || "";
        const search = searchParams.get("search") || "";
        const itemCategory = searchParams.get("itemCategory") || "";
        const itemParams = new URLSearchParams();
        if (city) itemParams.set("city", city);
        if (search) itemParams.set("search", search);
        if (itemCategory) itemParams.set("category", itemCategory);
        const itemQuery = itemParams.toString();
        const [flatResult, itemResult] = await Promise.allSettled([
          listingType !== "items" ? api(`/marketplace/listings${query ? `?${query}` : ""}`) : Promise.resolve({ listings: [] }),
          listingType !== "flats" ? api(`/marketplace/rental-items${itemQuery ? `?${itemQuery}` : ""}`) : Promise.resolve({ items: [] })
        ]);
        if (active) {
          const errors = [];
          if (flatResult.status === "fulfilled") {
            setListings(flatResult.value.listings);
          } else {
            setListings([]);
            errors.push(`Flats and rooms could not be loaded: ${flatResult.reason.message}`);
          }
          if (itemResult.status === "fulfilled") {
            setItems(itemResult.value.items);
          } else {
            setItems([]);
            errors.push(`Other rental items could not be loaded: ${itemResult.reason.message}`);
          }
          setError(errors.join(" "));
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, listingType, searchParams]);

  function updateFilter(key, value) {
    const next = new URLSearchParams(searchParams);
    const normalizedValue = key === "city" && /^(all\s+)?india$/i.test(value.trim()) ? "" : value;
    if (normalizedValue) next.set(key, normalizedValue);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  }

  function setCategory(filters) {
    const next = new URLSearchParams(searchParams);
    next.set("type", "flats");
    next.delete("itemCategory");
    next.delete("bhkSize");
    next.delete("furnishing");
    Object.entries(filters).forEach(([key, value]) => next.set(key, value));
    setSearchParams(next, { replace: true });
  }

  const itemCategories = [...new Set(items.map((item) => item.category))].sort();
  const selectedCity = searchParams.get("city") || "";
  const cityOptions = [...new Set([
    ...cities,
    ...listings.map((listing) => listing.city),
    ...items.map((item) => item.city),
    selectedCity
  ].filter(Boolean))].sort((left, right) => left.localeCompare(right));
  const resultCount = listings.length + items.length;

  return (
    <main className="marketplace">
      <section className="hero">
        <div>
          <span className="eyebrow">Verified rentals near you</span>
          <h1>Find a place or something to rent.</h1>
          <p>Explore homes, rooms, and useful items with clear prices, owner terms, and location-based search.</p>
          <button className="primary-button" type="button" onClick={() => document.getElementById("marketplace-listings")?.scrollIntoView({ behavior: "smooth" })}>
            Explore rentals <ArrowRight size={17} />
          </button>
          {user && !user.isAdmin && <Link className="hero-list-item-link" to="/items/new"><Package size={16} /> List an item</Link>}
        </div>
        <div className="hero-visual">
          <img src="/images/rentify-home-hero.jpg" alt="Contemporary apartment homes" />
          <span>Live in a better space</span>
        </div>
      </section>

      <section className="section">
        <div className="section-heading"><h2>Find rentals across India</h2>
          <button type="button" onClick={() => setSearchParams({}, { replace: true })}>Clear Filters</button>
        </div>
        <div className="marketplace-filters">
          <label className="city-filter">Location
            <select aria-label="Filter by city" value={selectedCity} onChange={(event) => updateFilter("city", event.target.value)}>
              <option value="">All India</option>
              {cityOptions.map((city) => <option key={city} value={city}>{city}</option>)}
            </select>
            {cityError && <small className="city-filter-error">City list unavailable: {cityError}</small>}
          </label>
          <label>Rental type
            <select value={listingType} onChange={(event) => updateFilter("type", event.target.value === "all" ? "" : event.target.value)}>
              <option value="all">All rentals</option>
              <option value="flats">Flats and rooms</option>
              <option value="items">Other items</option>
            </select>
          </label>
          {(listingType === "all" || listingType === "flats") && <>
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
          </>}
          {listingType === "items" && <label>Item category
            <select value={searchParams.get("itemCategory") || ""} onChange={(event) => updateFilter("itemCategory", event.target.value)}>
              <option value="">All items</option>
              {itemCategories.map((category) => <option key={category}>{category}</option>)}
            </select>
          </label>}
        </div>
        {(listingType === "all" || listingType === "flats") && <div className="category-tiles">
          {categories.map(({ title, filters }) => (
            <button type="button" className="category-tile" key={title} onClick={() => setCategory(filters)}>{title}</button>
          ))}
        </div>}
      </section>

      <section className="section" id="marketplace-listings">
        <div className="section-heading">
          <div><h2>{listingType === "items" ? "Items for rent" : listingType === "flats" ? "Available flats and rooms" : "Available rentals"}</h2><p>{loading ? "Updating listings..." : `${resultCount} rental${resultCount === 1 ? "" : "s"} found`}</p></div>
          {user && !user.isAdmin && <Link className="secondary-button" to="/items/new"><Package size={16} /> List an item</Link>}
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
          {items.map((item) => (
            <button className="listing-card listing-card-button rental-item-listing-card" type="button" key={item.id} onClick={() => navigate(`/rental-items/${item.id}`)}>
              {item.photos[0] ? <img className="rental-item-listing-photo" src={item.photos[0].url} alt={item.title} loading="lazy" /> : <div className="listing-image"><Package size={48} /></div>}
              <div className="listing-body">
                <div className="listing-meta"><span>{item.category}</span></div>
                <h3>{item.title}</h3>
                <p><MapPin size={14} /> {item.city} · {item.address}</p>
                <p>{item.ownerName ? `Listed by ${item.ownerName}` : "Community listing"}</p>
                <b>₹{Number(item.price).toLocaleString("en-IN")} <small>/ {item.billingUnit.toLowerCase()}</small></b>
                <span className="listing-card-cta">View details <ArrowRight size={14} /></span>
              </div>
            </button>
          ))}
          {!loading && !resultCount && !error && (
            <div className="empty-state location-empty-state" role="status">
              <p>{selectedCity ? `No active rentals are available in ${selectedCity}.` : "No rentals match these filters."}</p>
              {selectedCity && <button className="secondary-button" type="button" onClick={() => updateFilter("city", "")}>Show all India</button>}
              {!selectedCity && <p>Try another location or search.</p>}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
