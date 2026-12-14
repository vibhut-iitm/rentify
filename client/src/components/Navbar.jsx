import { useEffect, useState } from "react";
import { LogOut, MapPin, Menu, Package, Search, UserCircle, X } from "lucide-react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import logo from "../assets/logo_rentify.png";
import { api } from "../api";

const cityOptions = ["India", "Prayagraj", "Lucknow", "Varanasi", "Kanpur", "Noida", "Delhi"];
const bhkOptions = ["", "1 RK", "1 BHK", "2 BHK", "3 BHK", "4 BHK", "Studio", "Shared"];

export default function Navbar({ user, onLogout, authPage = false }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const searchValue = searchParams.get("search") || "";
  const city = searchParams.get("city") || "";
  const bhkSize = searchParams.get("bhkSize") || "";
  const [search, setSearch] = useState(searchValue);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const isMarketplace = location.pathname === "/";

  useEffect(() => setSearch(searchValue), [searchValue]);

  function closeMobileMenu() {
    setMobileMenuOpen(false);
  }

  function updateMarketplaceParams(updates) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(updates)) {
      const normalizedValue = key === "city" && /^(all\s+)?india$/i.test(value.trim()) ? "" : value;
      if (normalizedValue) next.set(key, normalizedValue);
      else next.delete(key);
    }
    const query = next.toString();
    navigate({ pathname: "/", search: query ? `?${query}` : "" }, { replace: true });
    closeMobileMenu();
  }

  async function logout() {
    setLogoutError("");
    try {
      await api("/auth/logout", { method: "POST" });
    } catch (requestError) {
      setLogoutError(requestError.message);
      return;
    }
    onLogout();
    closeMobileMenu();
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
        <Link className="brand" to="/" aria-label="Rentify" onClick={closeMobileMenu}><img src={logo} alt="" /></Link>
        <button
          className="navbar-menu-toggle"
          type="button"
          aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={mobileMenuOpen}
          aria-controls="navbar-content"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
        <div id="navbar-content" className={`navbar-center${mobileMenuOpen ? " is-open" : ""}`}>
          {isMarketplace && (
            <>
              <label className="location">
                <MapPin size={17} />
                <span><small>Renting in</small>
                  <input aria-label="Filter by city" list="rentify-cities" value={city} placeholder="All India" onChange={(event) => updateMarketplaceParams({ city: event.target.value })} />
                  <datalist id="rentify-cities">{cityOptions.map((option) => <option key={option} value={option} />)}</datalist>
                </span>
              </label>
              <form className="search" role="search" onSubmit={(event) => { event.preventDefault(); updateMarketplaceParams({ search }); }}>
                <select aria-label="Filter by BHK" value={bhkSize} onChange={(event) => updateMarketplaceParams({ bhkSize: event.target.value })}>
                  {bhkOptions.map((option) => <option value={option} key={option}>{option || "All"}</option>)}
                </select>
                <input aria-label="Search listings" placeholder="Search listings" value={search} onChange={(event) => setSearch(event.target.value)} />
                <button type="submit" aria-label="Search"><Search size={20} /></button>
              </form>
            </>
          )}
          <nav className="workspace" aria-label="Main navigation">
            <Link to="/" onClick={closeMobileMenu}>Marketplace</Link>
            {user?.isLandlord ? (
              <Link to="/landlord" onClick={closeMobileMenu}>Landlord Dashboard</Link>
            ) : user?.isAdmin ? (
              <Link to="/admin" onClick={closeMobileMenu}>Admin Dashboard</Link>
            ) : user?.isFlatAdmin ? (
              <Link to="/flat-admin" onClick={closeMobileMenu}>Flat Admin</Link>
            ) : user ? (
              <Link to="/tenant" onClick={closeMobileMenu}>My Flat</Link>
            ) : null}
            {user && !user.isAdmin && <Link to="/my-rentals" onClick={closeMobileMenu}>My Rentals</Link>}
            {user && !user.isAdmin && <Link to="/items/new" onClick={closeMobileMenu}>List an Item</Link>}
            {user?.isAdmin && <Link to="/admin/rentals" onClick={closeMobileMenu}>Rental Reports</Link>}
          </nav>
        </div>
        <div className="navbar-actions">
          {user ? (
            <>
              <div className="navbar-user">
                <UserCircle size={20} />
                <span><b>{user.fullName}</b><small>{user.kycStatus}</small></span>
              </div>
              <button className="logout-button" type="button" onClick={logout}>
                <LogOut size={17} />
                <span>Log out</span>
              </button>
            </>
          ) : (
            <Link className="profile" to="/login" onClick={closeMobileMenu}><UserCircle size={20} /><span><b>Hello, Sign in</b><small>Account</small></span></Link>
          )}
        </div>
      </header>
      {logoutError && <div className="navbar-logout-error alert" role="alert">Could not log out: {logoutError}</div>}
      {isMarketplace && (
        <nav className="category-ribbon" aria-label="Popular listing filters">
          {ribbonFilters.map(([label, filters]) => (
            <button key={label} type="button" onClick={() => updateMarketplaceParams({ type: "flats", itemCategory: "", bhkSize: "", furnishing: "", ...filters })}>{label}</button>
          ))}
          <Link to={user?.isAdmin ? "/admin/landlords" : user?.isLandlord ? "/landlord" : "/login"} onClick={closeMobileMenu}>
            {user?.isAdmin ? "Landlord Properties" : "List Your Property"}
          </Link>
          <Link to={user && !user.isAdmin ? "/items/new" : "/login"} onClick={closeMobileMenu}><Package size={15} /> List an Item</Link>
          {user && <Link to={user.isAdmin ? "/admin/rentals" : "/my-rentals"} onClick={closeMobileMenu}>{user.isAdmin ? "Rental Reports" : "My Rentals"}</Link>}
        </nav>
      )}
    </>
  );
}
