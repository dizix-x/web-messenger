import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PASSWORD_MIN, type AuthUser } from "@messenger/shared";
import { BrandMark } from "../components/BrandMark";
import { useAuth } from "../auth";
import { api, ApiError } from "../lib/api";
import { assertSafePassword } from "../lib/passwordSafety";
import { generateAndStoreIdentity, hasStoredIdentity, unlockIdentity } from "../lib/e2ee";

export function ChangePasswordPage() {
  const { setUser, clearPasswordChange, user } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password !== password2) {
      setError("Пароли не совпадают");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const weak = await assertSafePassword(password);
      if (weak) {
        setError(weak);
        return;
      }
      const data = await api<{ user: AuthUser }>("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      if (user) {
        const exists = await hasStoredIdentity(user.id);
        if (!exists) {
          const { publicKeySpki } = await generateAndStoreIdentity(user.id, password);
          await api("/api/messenger/profile", {
            method: "PATCH",
            body: JSON.stringify({ publicKey: publicKeySpki }),
          });
        } else {
          await unlockIdentity(user.id, password);
        }
      }
      setUser(data.user);
      clearPasswordChange();
      navigate(data.user.isAdmin ? "/admin" : "/app");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сменить пароль");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell auth-pad" style={{ alignItems: "center", justifyContent: "center" }}>
      <div className="panel fade-up" style={{ width: "min(420px, 100%)", padding: "2rem" }}>
        <BrandMark size={88} withWordmark />
        <h1 style={{ margin: "1.25rem 0 0.35rem", fontSize: "1.35rem" }}>Новый пароль</h1>
        <p style={{ margin: "0 0 1.25rem", color: "var(--text-muted)", fontSize: "0.95rem" }}>
          Задайте уникальный пароль (не из известных утечек). Им же шифруется ваш приватный E2EE-ключ
          на устройстве.
        </p>
        <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.85rem" }}>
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
          <div className="field">
            <label>Повторите пароль</label>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              value={password2}
              onChange={(e) => setPassword2(e.target.value)}
              required
            />
          </div>
          {error && <div className="badge badge-danger">{error}</div>}
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Сохранение…" : "Сохранить пароль"}
          </button>
        </form>
      </div>
    </div>
  );
}
