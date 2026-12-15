import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import Navbar from "./components/Navbar";
import MarketplaceHome from "./pages/MarketplaceHome";
import ListingDetail from "./pages/ListingDetail";
import LandlordDashboard from "./pages/LandlordDashboard";
import FlatAdminSetup from "./pages/FlatAdminSetup";
import TenantDashboard from "./pages/TenantDashboard";
import AdminDashboard from "./pages/AdminDashboard";
import AdminLandlords from "./pages/AdminLandlords";
import RentalItemForm from "./pages/RentalItemForm";
import RentalItemDetail from "./pages/RentalItemDetail";
import RentalHistory from "./pages/RentalHistory";
import AdminRentalReports from "./pages/AdminRentalReports";
import Login from "./pages/Login";
import { api } from "./api";

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const location = useLocation();

  useEffect(() => {
    api("/auth/me").then((data) => setUser(data.user)).catch(() => setUser(null)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const expireSession = () => setUser(null);
    window.addEventListener("rentify:session-expired", expireSession);
    return () => window.removeEventListener("rentify:session-expired", expireSession);
  }, []);

  if (loading) return <div className="loading-screen">Loading Rentify...</div>;

  const isDashboardPath = location.pathname.startsWith("/admin") ||
    ["/landlord", "/flat-admin", "/tenant", "/my-rentals"].includes(location.pathname);
  const backgroundVideo = isDashboardPath
    ? user?.isAdmin
      ? "/videos/dashboards/admin.mp4"
      : user?.isLandlord
        ? "/videos/dashboards/landlord.mp4"
        : "/videos/dashboards/member.mp4"
    : null;

  return (
    <div className={`app${backgroundVideo ? " has-video-background" : ""}`}>
      {backgroundVideo && (
        <div className="dashboard-video-background" aria-hidden="true">
          <video autoPlay muted loop playsInline preload="metadata">
            <source src={backgroundVideo} type="video/mp4" />
          </video>
          <div className="dashboard-video-overlay" />
        </div>
      )}
      <Navbar user={user} onLogout={() => setUser(null)} authPage={location.pathname === "/login"} />
      <Routes>
        <Route path="/" element={<MarketplaceHome user={user} />} />
        <Route path="/listings/:id" element={<ListingDetail user={user} />} />
        <Route path="/rental-items/:itemId" element={<RentalItemDetail user={user} />} />
        <Route path="/login" element={<Login onLogin={setUser} />} />
        <Route path="/items/new" element={user ? (user.isAdmin ? <Navigate to="/admin" replace /> : <RentalItemForm />) : <Navigate to="/login" replace />} />
        <Route path="/my-rentals" element={user ? (user.isAdmin ? <Navigate to="/admin/rentals" replace /> : <RentalHistory />) : <Navigate to="/login" replace />} />
        <Route path="/landlord" element={user ? (user.isLandlord ? <LandlordDashboard /> : <Navigate to={`/${user.defaultWorkspace || "tenant"}`} replace />) : <Navigate to="/login" />} />
        <Route path="/flat-admin" element={user ? (user.isFlatAdmin ? <FlatAdminSetup /> : <Navigate to={`/${user.defaultWorkspace || "tenant"}`} replace />) : <Navigate to="/login" />} />
        <Route path="/tenant" element={user ? (user.isLandlord || user.isAdmin ? <Navigate to={`/${user.defaultWorkspace}`} replace /> : <TenantDashboard user={user} onKycSubmitted={(kycStatus) => setUser((current) => ({ ...current, kycStatus }))} />) : <Navigate to="/login" />} />
        <Route path="/admin/landlords" element={user ? (user.isAdmin ? <AdminLandlords /> : <Navigate to={`/${user.defaultWorkspace}`} replace />) : <Navigate to="/login" />} />
        <Route path="/admin/rentals" element={user ? (user.isAdmin ? <AdminRentalReports /> : <Navigate to={`/${user.defaultWorkspace}`} replace />) : <Navigate to="/login" />} />
        <Route path="/admin" element={user ? (user.isAdmin ? <AdminDashboard /> : <Navigate to={`/${user.defaultWorkspace}`} replace />) : <Navigate to="/login" />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </div>
  );
}
