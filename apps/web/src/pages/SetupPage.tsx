import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PASSWORD_MIN, type AuthUser } from "@messenger/shared";
import { BrandMark } from "../components/BrandMark";
import { useAuth } from "../auth";
import { api, ApiError } from "../lib/api";
import { generateAndStoreIdentity } from "../lib/e2ee";
import { assertSafePassword } from "../lib/passwordSafety";

export function SetupPage() {
  const { setUser, user } = useAuth();
  const navigate = useNavigate();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      const weak = await assertSafePassword(password);
      if (weak) {
        setError(weak);
        return;
      }
      const { publicKeySpki } = await generateAndStoreIdentity(user.id, password);
      const data = await api<{ user: AuthUser }>("/api/auth/setup-profile", {
        method: "POST",
        body: JSON.stringify({
          login,
          password,
          handle: handle.replace(/^@/, ""),
          displayName,
          publicKey: publicKeySpki,
        }),
      });
      setUser(data.user);
      navigate("/app");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось завершить настройку");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell auth-pad" style={{ alignItems: "center", justifyContent: "center" }}>
      <div className="panel fade-up" style={{ width: "min(480px, 100%)", padding: "2rem" }}>
        <BrandMark size={88} withWordmark />
        <h1 style={{ margin: "1.25rem 0 0.35rem", fontSize: "1.35rem" }}>Настройка профиля</h1>
        <p style={{ margin: "0 0 1.25rem", color: "var(--text-muted)", fontSize: "0.95rem" }}>
          Создаём E2EE-ключи на этом устройстве. Приватный ключ не уходит на сервер — только
          публичный. Пароль должен быть уникальным (не из утечек).
        </p>
        <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.85rem" }}>
          <div className="field">
            <label>Отображаемое имя</label>
            <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </div>
          <div className="field">
            <label>Ник (@handle)</label>
            <input
              className="input"
              placeholder="@username"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label>Новый логин</label>
            <input className="input" autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} required />
          </div>
          <div className="field">
            <label>Новый пароль (от {PASSWORD_MIN} символов)</label>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && <div className="badge badge-danger">{error}</div>}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Создание ключей…" : "Активировать аккаунт"}
          </button>
        </form>
      </div>
    </div>
  );
}
