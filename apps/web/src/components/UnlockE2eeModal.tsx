import { FormEvent, useState } from "react";
import { BrandMark } from "./BrandMark";
import { unlockIdentity, hasStoredIdentity, generateAndStoreIdentity } from "../lib/e2ee";
import { api } from "../lib/api";
import type { AuthUser } from "@messenger/shared";

type Props = {
  user: AuthUser;
  onUnlocked: () => void;
};

/** After refresh, private keys stay locked until account password is entered. */
export function UnlockE2eeModal({ user, onUnlocked }: Props) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const exists = await hasStoredIdentity(user.id);
      if (!exists) {
        const { publicKeySpki } = await generateAndStoreIdentity(user.id, password);
        await api("/api/messenger/profile", {
          method: "PATCH",
          body: JSON.stringify({ publicKey: publicKeySpki }),
        });
        onUnlocked();
        return;
      }
      const ok = await unlockIdentity(user.id, password);
      if (!ok) {
        setError("Неверный пароль или ключи повреждены");
        return;
      }
      if (!user.publicKey) {
        const { getSessionPublicSpki } = await import("../lib/e2ee");
        const spki = getSessionPublicSpki();
        if (spki) {
          await api("/api/messenger/profile", {
            method: "PATCH",
            body: JSON.stringify({ publicKey: spki }),
          });
        }
      }
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось разблокировать");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "rgba(0,0,0,0.65)",
        display: "grid",
        placeItems: "center",
        padding: 16,
      }}
    >
      <form
        className="panel fade-up"
        onSubmit={onSubmit}
        style={{ width: "min(420px, 100%)", padding: "1.5rem", display: "grid", gap: 12 }}
      >
        <BrandMark size={56} withWordmark />
        <h2 style={{ margin: 0, fontSize: "1.15rem" }}>Разблокировка E2EE</h2>
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.9rem" }}>
          Приватный ключ хранится только на этом устройстве. Введите пароль аккаунта, чтобы
          расшифровывать сообщения.
        </p>
        <div className="field">
          <label>Пароль аккаунта</label>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus
          />
        </div>
        {error && <div className="badge badge-danger">{error}</div>}
        <button className="btn btn-primary" disabled={busy || !password}>
          {busy ? "…" : "Разблокировать"}
        </button>
      </form>
    </div>
  );
}
