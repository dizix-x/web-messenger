import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AuthUser, BlockedIpDto, PublicUser, UserStatus } from "@messenger/shared";
import { PASSWORD_MIN } from "@messenger/shared";
import { BrandMark } from "../components/BrandMark";
import { useAuth } from "../auth";
import { api, ApiError } from "../lib/api";
import { useMessengerSocket } from "../lib/ws";
import { Link } from "react-router-dom";
import { assertSafePassword } from "../lib/passwordSafety";
import { generateAndStoreIdentity, hasStoredIdentity, unlockIdentity } from "../lib/e2ee";

type AdminUser = PublicUser & { login?: string; mustChangePassword?: boolean };

const STATUS_LABEL: Record<string, string> = {
  PENDING: "Ожидает",
  ACTIVE: "Активен",
  BLOCKED: "Временно заблокирован",
  TERMINATED: "Удалён",
};

export function AdminPage() {
  const { user, logout, setUser } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [ips, setIps] = useState<BlockedIpDto[]>([]);
  const [creds, setCreds] = useState<{ login: string; password: string; note?: string } | null>(
    null,
  );
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [adminLogin, setAdminLogin] = useState(user?.login ?? "");
  const [adminCurrentPassword, setAdminCurrentPassword] = useState("");
  const [adminNewPassword, setAdminNewPassword] = useState("");
  const [adminNewPassword2, setAdminNewPassword2] = useState("");
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountOk, setAccountOk] = useState<string | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [u, b] = await Promise.all([
      api<{ users: AdminUser[] }>("/api/admin/users"),
      api<{ ips: BlockedIpDto[] }>("/api/admin/blocked-ips"),
    ]);
    setUsers(u.users);
    setIps(b.ips);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useMessengerSocket({
    onSecurityAlert: (message) => {
      setAlert(message);
      void refresh();
    },
    onLogout: () => {
      void logout();
    },
  });

  async function provision() {
    setBusy(true);
    try {
      const data = await api<{
        credentials: { login: string; password: string };
      }>("/api/admin/provision", { method: "POST" });
      setCreds({
        ...data.credentials,
        note: "Новый аккаунт. Пользователь войдёт и пройдёт настройку профиля.",
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(id: string) {
    setBusy(true);
    try {
      const data = await api<{
        credentials: { login: string; password: string };
      }>(`/api/admin/users/${id}/reset-password`, { method: "POST" });
      setCreds({
        ...data.credentials,
        note: "Временный пароль. После входа пользователь обязан задать новый.",
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(id: string, status: UserStatus) {
    if (status === "TERMINATED") {
      const ok = window.confirm(
        "Удалить аккаунт полностью? Сообщения, личные чаты и участие в группах будут стёрты без возможности восстановления.",
      );
      if (!ok) return;
    }
    await api(`/api/admin/users/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    await refresh();
  }

  async function unblock(ip: string) {
    await api(`/api/admin/blocked-ips/${encodeURIComponent(ip)}/unblock`, {
      method: "POST",
    });
    await refresh();
  }

  async function saveAdminAccount(e: FormEvent) {
    e.preventDefault();
    setAccountError(null);
    setAccountOk(null);

    const loginChanged = adminLogin.trim() !== (user?.login ?? "");
    const passwordChanged = Boolean(adminNewPassword);
    if (!loginChanged && !passwordChanged) {
      setAccountError("Укажите новый логин и/или новый пароль");
      return;
    }
    if (passwordChanged && adminNewPassword !== adminNewPassword2) {
      setAccountError("Новые пароли не совпадают");
      return;
    }
    if (!adminCurrentPassword) {
      setAccountError("Введите текущий пароль");
      return;
    }

    setAccountBusy(true);
    try {
      if (passwordChanged) {
        const weak = await assertSafePassword(adminNewPassword);
        if (weak) {
          setAccountError(weak);
          return;
        }
      }

      const body: {
        currentPassword: string;
        login?: string;
        password?: string;
      } = { currentPassword: adminCurrentPassword };
      if (loginChanged) body.login = adminLogin.trim();
      if (passwordChanged) body.password = adminNewPassword;

      const data = await api<{ user: AuthUser }>("/api/admin/account", {
        method: "PATCH",
        body: JSON.stringify(body),
      });

      setUser(data.user);

      if (passwordChanged && user) {
        const exists = await hasStoredIdentity(user.id);
        if (exists) {
          await unlockIdentity(user.id, adminNewPassword);
        } else {
          const { publicKeySpki } = await generateAndStoreIdentity(user.id, adminNewPassword);
          await api("/api/messenger/profile", {
            method: "PATCH",
            body: JSON.stringify({ publicKey: publicKeySpki }),
          });
        }
      }

      setAdminCurrentPassword("");
      setAdminNewPassword("");
      setAdminNewPassword2("");
      setAdminLogin(data.user.login);
      setAccountOk("Данные администратора обновлены");
    } catch (err) {
      setAccountError(err instanceof ApiError ? err.message : "Не удалось сохранить");
    } finally {
      setAccountBusy(false);
    }
  }

  return (
    <div className="app-shell page-pad">
      {alert && (
        <div className="toast" role="alert">
          <strong style={{ color: "var(--danger)" }}>Безопасность</strong>
          <div style={{ marginTop: 4 }}>{alert}</div>
          <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => setAlert(null)}>
            Закрыть
          </button>
        </div>
      )}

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
        <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap" }}>
          <span className="badge">Админ · {user?.login}</span>
          <Link className="btn btn-ghost" to="/app">
            Мессенджер
          </Link>
          <button className="btn btn-ghost" onClick={() => void logout()}>
            Выйти
          </button>
        </div>
      </header>

      <section className="panel fade-up" style={{ padding: "1.15rem", marginBottom: "1rem" }}>
        <h2 style={{ margin: "0 0 0.35rem", fontSize: "1.05rem" }}>Аккаунт администратора</h2>
        <p style={{ margin: "0 0 1rem", color: "var(--text-muted)", fontSize: "0.9rem" }}>
          Смена логина и пароля входа в админку. Нужен текущий пароль. Новый пароль — от{" "}
          {PASSWORD_MIN} символов, не из известных утечек.
        </p>
        <form
          onSubmit={(e) => void saveAdminAccount(e)}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))",
            gap: "0.85rem",
            alignItems: "end",
          }}
        >
          <div className="field">
            <label>Логин</label>
            <input
              className="input"
              autoComplete="username"
              value={adminLogin}
              onChange={(e) => setAdminLogin(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label>Текущий пароль</label>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              value={adminCurrentPassword}
              onChange={(e) => setAdminCurrentPassword(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label>Новый пароль (необязательно)</label>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              value={adminNewPassword}
              onChange={(e) => setAdminNewPassword(e.target.value)}
              placeholder="Оставьте пустым, если не меняете"
            />
          </div>
          <div className="field">
            <label>Повтор нового пароля</label>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              value={adminNewPassword2}
              onChange={(e) => setAdminNewPassword2(e.target.value)}
              placeholder="Если задаёте новый"
            />
          </div>
          <button className="btn btn-primary" disabled={accountBusy} type="submit">
            {accountBusy ? "Сохранение…" : "Сохранить логин / пароль"}
          </button>
        </form>
        {accountError && (
          <div className="badge badge-danger" style={{ marginTop: 12 }}>
            {accountError}
          </div>
        )}
        {accountOk && (
          <div className="badge badge-ok" style={{ marginTop: 12 }}>
            {accountOk}
          </div>
        )}
      </section>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))",
          gap: "1rem",
        }}
      >
        <section className="panel fade-up" style={{ padding: "1.15rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Выдача доступа</h2>
            <button className="btn btn-primary" disabled={busy} onClick={() => void provision()}>
              Дать доступ
            </button>
          </div>
          <p style={{ color: "var(--text-muted)", fontSize: "0.9rem" }}>
            Создаёт приглашение со статусом «Ожидает» и временными логином/паролем.
          </p>
          {creds && (
            <div
              style={{
                marginTop: "0.75rem",
                padding: "0.9rem",
                borderRadius: "var(--radius-sm)",
                background: "rgba(0,0,0,0.35)",
                border: "1px solid var(--border)",
                fontFamily: "var(--mono)",
                fontSize: "0.85rem",
              }}
            >
              {creds.note && (
                <div style={{ fontFamily: "var(--font)", color: "var(--text-muted)", marginBottom: 8 }}>
                  {creds.note}
                </div>
              )}
              <div>логин: {creds.login}</div>
              <div>пароль: {creds.password}</div>
              <button
                className="btn btn-ghost"
                style={{ marginTop: 8 }}
                onClick={() =>
                  void navigator.clipboard.writeText(`${creds.login}\n${creds.password}`)
                }
              >
                Скопировать
              </button>
            </div>
          )}
        </section>

        <section className="panel fade-up" style={{ padding: "1.15rem" }}>
          <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.05rem" }}>Чёрный список IP</h2>
          <div style={{ display: "grid", gap: "0.55rem", maxHeight: 320, overflow: "auto" }}>
            {ips.length === 0 && (
              <div style={{ color: "var(--text-muted)", fontSize: "0.9rem" }}>Нет заблокированных IP</div>
            )}
            {ips.map((row) => (
              <div
                key={row.ipAddress}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                  alignItems: "center",
                  flexWrap: "wrap",
                  padding: "0.65rem 0.75rem",
                  borderRadius: "var(--radius-sm)",
                  background: "rgba(0,0,0,0.25)",
                  border: "1px solid var(--border)",
                }}
              >
                <div>
                  <div style={{ fontFamily: "var(--mono)", fontSize: "0.85rem" }}>{row.ipAddress}</div>
                  <div style={{ color: "var(--text-muted)", fontSize: "0.75rem" }}>
                    {row.reason ?? "—"} · {new Date(row.blockedAt).toLocaleString("ru-RU")}
                  </div>
                </div>
                <button className="btn btn-ghost" onClick={() => void unblock(row.ipAddress)}>
                  Разблокировать
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="panel fade-up" style={{ padding: "1.15rem" }}>
        <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.05rem" }}>Пользователи</h2>
        <div style={{ display: "grid", gap: "0.55rem" }}>
          {users.map((u) => (
            <div key={u.id} className="admin-user-row">
              <div>
                <div style={{ fontWeight: 600 }}>{u.displayName ?? "—"}</div>
                <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
                  {u.handle ? `@${u.handle}` : "без ника"} · логин: {u.login ?? "—"} ·{" "}
                  {STATUS_LABEL[u.status] ?? u.status}
                  {u.mustChangePassword ? " · нужен новый пароль" : ""}
                </div>
                <button
                  className="btn btn-ghost"
                  style={{ marginTop: 8, padding: "0.35rem 0.65rem", fontSize: "0.8rem" }}
                  disabled={busy || u.status === "TERMINATED"}
                  onClick={() => void resetPassword(u.id)}
                >
                  Сбросить пароль
                </button>
              </div>
              <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                {(["ACTIVE", "BLOCKED", "TERMINATED"] as UserStatus[]).map((s) => (
                  <button
                    key={s}
                    className={s === "TERMINATED" ? "btn btn-danger" : "btn btn-ghost"}
                    style={{
                      padding: "0.4rem 0.6rem",
                      fontSize: "0.75rem",
                      borderColor: u.status === s ? "var(--accent)" : undefined,
                    }}
                    onClick={() => void setStatus(u.id, s)}
                  >
                    {s === "TERMINATED" ? "Удалить" : STATUS_LABEL[s]}
                  </button>
                ))}
              </div>
              <span className={u.status === "ACTIVE" ? "badge badge-ok" : "badge badge-danger"}>
                {STATUS_LABEL[u.status] ?? u.status}
              </span>
            </div>
          ))}
          {users.length === 0 && (
            <div style={{ color: "var(--text-muted)" }}>Пока нет пользователей</div>
          )}
        </div>
      </section>
    </div>
  );
}
