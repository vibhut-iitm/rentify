import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

export default function Login({ onLogin }) {
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [accountType, setAccountType] = useState("TENANT");
  const [error, setError] = useState("");
  const navigate = useNavigate();

  async function submit(event) {
    event.preventDefault();
    setError("");
    try {
      if (creatingAccount) {
        await api("/auth/register", {
          method: "POST",
          body: JSON.stringify({ fullName, username, email, phone, password, accountType })
        });
      }
      const data = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier: creatingAccount ? email : identifier, password })
      });
      onLogin(data.user);
      navigate(`/${data.user.defaultWorkspace || "tenant"}`);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <main className="auth-page">
      <video className="auth-background-video" autoPlay muted loop playsInline aria-hidden="true">
        <source src="/videos/loginpage.mp4" type="video/mp4" />
      </video>
      <div className="auth-background-overlay" aria-hidden="true" />
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-card-heading">
          <span className="auth-eyebrow">{creatingAccount ? "JOIN THE RENTIFY COMMUNITY" : "WELCOME TO RENTIFY"}</span>
          <h1>{creatingAccount ? "Find your place" : "Welcome home"}</h1>
          <p>{creatingAccount ? "Create an account to find or offer a place to call home" : "Sign in to continue to your space"}</p>
        </div>
        {creatingAccount && (
          <div className="auth-fields">
            <label>Account type
              <select value={accountType} onChange={(event) => setAccountType(event.target.value)}>
                <option value="TENANT">Member / Tenant</option>
                <option value="LANDLORD">Landlord</option>
              </select>
            </label>
            <label>Full name<input value={fullName} onChange={(event) => setFullName(event.target.value)} autoComplete="name" required /></label>
            <label>Username<input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" minLength={3} maxLength={30} pattern="[A-Za-z0-9_-]+" required /></label>
            <label>Phone number<input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" minLength={10} required /></label>
            <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
          </div>
        )}
        {error && <div className="alert">{error}</div>}
        <div className="auth-fields">
          {!creatingAccount && <label>Username or email<input value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" required /></label>}
          <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={creatingAccount ? "new-password" : "current-password"} minLength={creatingAccount ? 8 : undefined} required /></label>
        </div>
        <button className="primary-button" type="submit">{creatingAccount ? "Create account" : "Sign in"}</button>
        <div className="auth-switch">
          <span>{creatingAccount ? "Already have an account?" : "New to Rentify?"}</span>
          <button className="auth-mode-toggle" type="button" onClick={() => { setCreatingAccount((value) => !value); setError(""); }}>
            {creatingAccount ? "Sign in" : "Create a landlord or member account"}
          </button>
        </div>
      </form>
    </main>
  );
}
