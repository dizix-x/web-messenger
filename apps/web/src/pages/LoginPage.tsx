import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BrandMark } from "../components/BrandMark";
import { useAuth } from "../auth";
import { ApiError } from "../lib/api";

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await login(loginName, password);
      if (res.needsSetup) navigate("/setup");
      else if (res.needsPasswordChange) navigate("/change-password");
      else navigate("/app");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message === "Invalid credentials"
            ? "Неверный логин или пароль"
            : err.message === "IP blocked"
              ? "IP-адрес заблокирован"
              : err.message
          : "Ошибка входа";
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell auth-pad" style={{ alignItems: "center", justifyContent: "center" }}>
      <div className="panel fade-up" style={{ width: "min(420px, 100%)", padding: "2rem" }}>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: "1.5rem" }}>
          <BrandMark size={108} withWordmark />
        </div>
        <h1 style={{ margin: "0 0 0.35rem", fontSize: "1.35rem", textAlign: "center" }}>С возвращением</h1>
        <p style={{ margin: "0 0 1.5rem", color: "var(--text-muted)", textAlign: "center", fontSize: "0.95rem" }}>
          Войдите по приглашению, временному или постоянному логину.
        </p>
        <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.9rem" }}>
          <div className="field">
            <label htmlFor="login">Логин</label>
            <input
              id="login"
              className="input"
              autoComplete="username"
              value={loginName}
              onChange={(e) => setLoginName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Пароль</label>
            <input
              id="password"
              type="password"
              className="input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && (
            <div className="badge badge-danger" style={{ justifyContent: "center" }}>
              {error}
            </div>
          )}
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "Вход…" : "Продолжить"}
          </button>
        </form>
      </div>
    </div>
  );
}
