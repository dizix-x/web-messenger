import { FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import type { AuthUser } from "@messenger/shared";
import { BrandMark } from "../components/BrandMark";
import { Avatar } from "../components/Avatar";
import { useAuth } from "../auth";
import { api, ApiError } from "../lib/api";
import { compressImageToWebP, fileToDataUrl } from "../lib/crypto";

export function ProfilePage() {
  const { user, setUser, logout } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatarUrl ?? null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onPickAvatar(file: File) {
    setError(null);
    try {
      const webp = await compressImageToWebP(file, 256, 0.85);
      setAvatarUrl(await fileToDataUrl(webp));
    } catch {
      setError("Не удалось обработать изображение");
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const data = await api<{ user: AuthUser }>("/api/messenger/profile", {
        method: "PATCH",
        body: JSON.stringify({
          displayName: displayName.trim(),
          avatarUrl,
        }),
      });
      setUser(data.user);
      setOk("Профиль сохранён");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Ошибка сохранения");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell page-pad" style={{ maxWidth: 640, margin: "0 auto" }}>
      <header
        className="panel"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.9rem 1.1rem",
          gap: "1rem",
          flexWrap: "wrap",
        }}
      >
        <BrandMark size={56} withWordmark />
        <div style={{ display: "flex", gap: "0.6rem" }}>
          <Link className="btn btn-ghost" to="/app">
            Мессенджер
          </Link>
          <button className="btn btn-ghost" onClick={() => void logout()}>
            Выйти
          </button>
        </div>
      </header>

      <form className="panel fade-up" onSubmit={onSubmit} style={{ padding: "1.25rem", display: "grid", gap: "1rem" }}>
        <h1 style={{ margin: 0, fontSize: "1.25rem" }}>Личный профиль</h1>
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.9rem" }}>
          Имя и аватар видят собеседники и участники чатов. Ник @{user?.handle} неизменяем.
        </p>

        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <label style={{ cursor: "pointer" }} title="Сменить фото">
            <Avatar src={avatarUrl} name={displayName || user?.displayName} size={88} />
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onPickAvatar(f);
                e.target.value = "";
              }}
            />
          </label>
          <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
            Нажмите на аватар, чтобы загрузить новое фото
          </div>
        </div>

        <div className="field">
          <label>Отображаемое имя</label>
          <input
            className="input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={64}
            required
          />
        </div>

        <div className="field">
          <label>Логин</label>
          <input className="input" value={user?.login ?? ""} disabled />
        </div>

        {error && <div className="badge badge-danger">{error}</div>}
        {ok && <div className="badge badge-ok">{ok}</div>}

        <button className="btn btn-primary" disabled={busy || !displayName.trim()}>
          {busy ? "Сохранение…" : "Сохранить"}
        </button>
      </form>
    </div>
  );
}
