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
import Login from "./pages/Login";
import { api } from "./api";

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const location = useLocation();

  useEffect(() => {
    api("/auth/me").then((data) => setUser(data.user)).catch(() => setUser(null)).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="loading-screen">Loading Rentify...</div>;

  return (
    <div className="app">
      <Navbar user={user} onLogout={() => setUser(null)} authPage={location.pathname === "/login"} />
      <Routes>
        <Route path="/" element={<MarketplaceHome />} />
        <Route path="/listings/:id" element={<ListingDetail user={user} />} />
        <Route path="/login" element={<Login onLogin={setUser} />} />
        <Route path="/landlord" element={user ? (user.isLandlord ? <LandlordDashboard /> : <Navigate to={`/${user.defaultWorkspace || "tenant"}`} replace />) : <Navigate to="/login" />} />
        <Route path="/flat-admin" element={user ? (user.isFlatAdmin ? <FlatAdminSetup /> : <Navigate to={`/${user.defaultWorkspace || "tenant"}`} replace />) : <Navigate to="/login" />} />
        <Route path="/tenant" element={user ? (user.isLandlord || user.isAdmin ? <Navigate to={`/${user.defaultWorkspace}`} replace /> : <TenantDashboard user={user} onKycSubmitted={(kycStatus) => setUser((current) => ({ ...current, kycStatus }))} />) : <Navigate to="/login" />} />
        <Route path="/admin/landlords" element={user ? (user.isAdmin ? <AdminLandlords /> : <Navigate to={`/${user.defaultWorkspace}`} replace />) : <Navigate to="/login" />} />
        <Route path="/admin" element={user ? (user.isAdmin ? <AdminDashboard /> : <Navigate to={`/${user.defaultWorkspace}`} replace />) : <Navigate to="/login" />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </div>
  );
}
