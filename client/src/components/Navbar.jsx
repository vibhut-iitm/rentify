import { useEffect, useState } from "react";
import { Bell, ChevronDown, MapPin, Search, UserCircle } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import logo from "../assets/logo_rentify.png";
import { api } from "../api";

const cityOptions = ["Prayagraj", "Lucknow", "Varanasi", "Kanpur", "Noida", "Delhi"];
const bhkOptions = ["", "1 RK", "1 BHK", "2 BHK", "3 BHK", "4 BHK", "Studio", "Shared"];

export default function Navbar({ user, onLogout, authPage = false }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const searchValue = searchParams.get("search") || "";
  const city = searchParams.get("city") || "";
  const bhkSize = searchParams.get("bhkSize") || "";
  const [search, setSearch] = useState(searchValue);

  useEffect(() => setSearch(searchValue), [searchValue]);

  function updateMarketplaceParams(updates) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    navigate({ pathname: "/", search: query ? `?${query}` : "" });
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    onLogout();
    navigate("/");
  }

  const ribbonFilters = [
    ["All Listings", {}],
    ["1 RK", { bhkSize: "1 RK" }],
    ["1 BHK", { bhkSize: "1 BHK" }],
    ["2 BHK", { bhkSize: "2 BHK" }],
    ["3 BHK", { bhkSize: "3 BHK" }],
    ["Shared / PG", { bhkSize: "Shared" }],
    ["Fully Furnished", { furnishing: "Fully Furnished" }]
  ];

  if (authPage) {
    return (
      <header className="auth-navbar">
        <Link className="brand" to="/" aria-label="Rentify"><img src={logo} alt="" /></Link>
        <Link className="auth-market-link" to="/">Back to marketplace</Link>
      </header>
    );
  }

  return (
    <>
      <header className="navbar">
        <Link className="brand" to="/" aria-label="Rentify"><img src={logo} alt="" /></Link>
        <div className="navbar-center">
          <label className="location">
            <MapPin size={17} />
            <span><small>Renting in</small>
              <select aria-label="Filter by city" value={city} onChange={(event) => updateMarketplaceParams({ city: event.target.value })}>
                <option value="">All cities</option>
                {cityOptions.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </span>
          </label>
          <form className="search" onSubmit={(event) => { event.preventDefault(); updateMarketplaceParams({ search }); }}>
            <select aria-label="Filter by BHK" value={bhkSize} onChange={(event) => updateMarketplaceParams({ bhkSize: event.target.value })}>
              {bhkOptions.map((option) => <option value={option} key={option}>{option || "All"}</option>)}
            </select>
            <input aria-label="Search listings" placeholder="Search listings" value={search} onChange={(event) => { setSearch(event.target.value); updateMarketplaceParams({ search: event.target.value }); }} />
            <button type="submit" aria-label="Search"><Search size={20} /></button>
          </form>
          <nav className="workspace" aria-label="Main navigation">
            <Link to="/">Marketplace</Link>
            {user?.isLandlord ? (
              <Link to="/landlord">Landlord Dashboard</Link>
            ) : user?.isAdmin ? (
              <Link to="/admin">Admin Dashboard</Link>
            ) : user?.isFlatAdmin ? (
              <Link to="/flat-admin">Flat Admin</Link>
            ) : user ? (
              <Link to="/tenant">My Flat</Link>
            ) : null}
          </nav>
        </div>
        <div className="navbar-actions">
          <button className="icon-button" aria-label="Notifications"><Bell size={20} /></button>
          {user ? (
            <button className="profile" onClick={logout}><UserCircle size={20} /><span><b>{user.fullName}</b><small>{user.kycStatus}</small></span><ChevronDown size={15} /></button>
          ) : (
            <Link className="profile" to="/login"><UserCircle size={20} /><span><b>Hello, Sign in</b><small>Account</small></span></Link>
          )}
        </div>
      </header>
      <nav className="category-ribbon">
        {ribbonFilters.map(([label, filters]) => (
          <button key={label} type="button" onClick={() => updateMarketplaceParams({ bhkSize: "", furnishing: "", ...filters })}>{label}</button>
        ))}
        <Link to={user?.isLandlord ? "/landlord" : "/login"}>List Your Property</Link>
      </nav>
    </>
  );
}
