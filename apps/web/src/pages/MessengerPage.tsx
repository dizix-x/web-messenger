import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { ChatSummary, MessageDto, PublicUser } from "@messenger/shared";
import { BrandMark } from "../components/BrandMark";
import { Avatar } from "../components/Avatar";
import { useAuth } from "../auth";
import { api } from "../lib/api";
import { useMessengerSocket } from "../lib/ws";
import {
  compressImageToWebP,
  decryptDmBlob,
  decryptDmMessage,
  decryptGroupBlob,
  decryptWithGroupKey,
  encryptDmBlob,
  encryptMessage,
  encryptGroupBlob,
  encryptWithGroupKey,
  fileToDataUrl,
  generateGroupPassphrase,
  getGroupKeyCache,
  setGroupKeyCache,
  clearGroupKeyCache,
} from "../lib/crypto";
import { UnlockE2eeModal } from "../components/UnlockE2eeModal";
import { isE2eeUnlocked } from "../lib/e2ee";

type Decrypted = MessageDto & { plain?: string; mediaPreview?: string };

export function MessengerPage() {
  const { user, logout, e2eeReady, setE2eeReady } = useAuth();
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Decrypted[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PublicUser[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupAvatarPreview, setGroupAvatarPreview] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [headerOpen, setHeaderOpen] = useState(false);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberResults, setMemberResults] = useState<PublicUser[]>([]);
  const [groupKeyInput, setGroupKeyInput] = useState("");
  const [groupKeyVersion, setGroupKeyVersion] = useState(0);
  const [mobilePane, setMobilePane] = useState<"list" | "chat">("list");

  function selectChat(id: string) {
    setActiveId(id);
    setMobilePane("chat");
  }

  const active = useMemo(() => chats.find((c) => c.id === activeId) ?? null, [chats, activeId]);
  const isGroup = active?.type === "GROUP";
  const isCreator = Boolean(active && user && active.createdById === user.id);
  const groupKey = active && isGroup ? getGroupKeyCache(active.id) : null;

  const refreshChats = useCallback(async () => {
    const data = await api<{ chats: ChatSummary[] }>("/api/messenger/chats");
    setChats(data.chats);
  }, []);

  useEffect(() => {
    void refreshChats();
  }, [refreshChats]);

  useEffect(() => {
    if (activeId && isGroup) {
      setGroupKeyInput(getGroupKeyCache(activeId) ?? "");
    } else {
      setGroupKeyInput("");
    }
    setHeaderOpen(false);
  }, [activeId, isGroup, groupKeyVersion]);

  const decryptBatch = useCallback(
    async (raw: MessageDto[], chat: ChatSummary | null) => {
      const out: Decrypted[] = [];
      const gKey = chat?.type === "GROUP" ? getGroupKeyCache(chat.id) : null;
      const peer =
        chat?.type === "DIRECT"
          ? chat.members.find((m) => m.id !== user?.id)
          : null;

      for (const m of raw) {
        const item: Decrypted = { ...m };
        try {
          if (chat?.type === "GROUP") {
            if (!gKey) item.plain = "[вставьте ключ группы в шапке]";
            else item.plain = await decryptWithGroupKey(m.ciphertext, m.nonce, gKey, chat.id);
          } else if (!m.keyEnvelope || m.keyEnvelope === "GROUP") {
            item.plain = "[нет ключа сообщения]";
          } else if (!user || !isE2eeUnlocked(user.id)) {
            item.plain = "[разблокируйте E2EE]";
          } else {
            try {
              item.plain = await decryptDmMessage(
                m.ciphertext,
                m.nonce,
                m.keyEnvelope,
                user.id,
                m.senderId,
              );
            } catch {
              item.plain = "[старое сообщение без E2EE или чужой ключ]";
            }
          }

          if (m.mediaUrl && m.mediaKey && chat) {
            const res = await fetch(m.mediaUrl);
            const buf = await res.arrayBuffer();
            if (chat.type === "GROUP" && gKey) {
              item.mediaPreview = await decryptGroupBlob(
                buf,
                m.mediaKey,
                gKey,
                chat.id,
                m.mediaMime ?? "image/webp",
              );
            } else if (chat.type === "DIRECT" && user && isE2eeUnlocked(user.id)) {
              try {
                item.mediaPreview = await decryptDmBlob(
                  buf,
                  m.mediaKey,
                  m.nonce,
                  user.id,
                  m.senderId,
                  m.mediaMime ?? "image/webp",
                );
              } catch {
                /* legacy media */
              }
            }
          }
        } catch {
          item.plain = item.plain ?? "[не удалось расшифровать]";
        }
        out.push(item);
      }
      void peer;
      return out;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groupKeyVersion, user?.id],
  );

  const loadMessages = useCallback(
    async (chatId: string) => {
      const chat = chats.find((c) => c.id === chatId) ?? null;
      const data = await api<{ messages: MessageDto[] }>(`/api/messenger/chats/${chatId}/messages`);
      setMessages(await decryptBatch(data.messages, chat));
    },
    [chats, decryptBatch],
  );

  useEffect(() => {
    if (activeId) void loadMessages(activeId);
  }, [activeId, loadMessages, e2eeReady, groupKeyVersion]);

  const { subscribe, connected } = useMessengerSocket({
    onLogout: (reason) => {
      alert(reason === "Logged in from another device" ? "Вход с другого устройства" : reason);
      void logout();
    },
    onMessage: (ev) => {
      if (ev.message.chatId !== activeId) return;
      void decryptBatch([ev.message], active).then((dec) => {
        setMessages((prev) => {
          const ids = new Set(prev.map((m) => m.id));
          const fresh = dec.filter((m) => !ids.has(m.id));
          return fresh.length ? [...prev, ...fresh] : prev;
        });
      });
    },
    onChatWiped: (chatId) => {
      clearGroupKeyCache(chatId);
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      setMessages((prev) => (activeId === chatId ? [] : prev));
      if (activeId === chatId) {
        setActiveId(null);
        setHeaderOpen(false);
        setMobilePane("list");
      }
    },
  });

  useEffect(() => {
    if (activeId) subscribe(activeId);
  }, [activeId, subscribe]);

  async function search(q: string) {
    setQuery(q);
    if (!q.trim()) {
      setResults([]);
      return;
    }
    const data = await api<{ users: PublicUser[] }>(
      `/api/messenger/search?q=${encodeURIComponent(q)}`,
    );
    setResults(data.users);
  }

  async function searchMembers(q: string) {
    setMemberQuery(q);
    if (!q.trim()) {
      setMemberResults([]);
      return;
    }
    const data = await api<{ users: PublicUser[] }>(
      `/api/messenger/search?q=${encodeURIComponent(q)}`,
    );
    setMemberResults(data.users);
  }

  async function openDirect(u: PublicUser) {
    const data = await api<{ chat: ChatSummary }>("/api/messenger/chats/direct", {
      method: "POST",
      body: JSON.stringify({ userId: u.id }),
    });
    await refreshChats();
    selectChat(data.chat.id);
    setResults([]);
    setQuery("");
  }

  async function onPickGroupAvatar(file: File) {
    const webp = await compressImageToWebP(file, 256, 0.85);
    setGroupAvatarPreview(await fileToDataUrl(webp));
  }

  async function createGroup(e: FormEvent) {
    e.preventDefault();
    if (!groupTitle.trim()) return;
    setCreatingGroup(true);
    setError(null);
    try {
      const data = await api<{ chat: ChatSummary }>("/api/messenger/chats/group", {
        method: "POST",
        body: JSON.stringify({
          title: groupTitle.trim(),
          avatarUrl: groupAvatarPreview,
        }),
      });
      const key = generateGroupPassphrase();
      setGroupKeyCache(data.chat.id, key);
      setGroupTitle("");
      setGroupAvatarPreview(null);
      setShowCreateGroup(false);
      setGroupKeyVersion((v) => v + 1);
      await refreshChats();
      selectChat(data.chat.id);
      setHeaderOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать группу");
    } finally {
      setCreatingGroup(false);
    }
  }

  async function addMember(u: PublicUser) {
    if (!active) return;
    setError(null);
    try {
      const data = await api<{ chat: ChatSummary }>(`/api/messenger/chats/${active.id}/members`, {
        method: "POST",
        body: JSON.stringify({ userId: u.id }),
      });
      setChats((prev) => prev.map((c) => (c.id === data.chat.id ? data.chat : c)));
      setMemberQuery("");
      setMemberResults([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось добавить");
    }
  }

  function applyGroupKey() {
    if (!activeId || !groupKeyInput.trim()) return;
    setGroupKeyCache(activeId, groupKeyInput.trim());
    setGroupKeyVersion((v) => v + 1);
  }

  async function wipeChat() {
    if (!active) return;
    const label = active.type === "GROUP" ? "группу" : "личный чат";
    const ok = window.confirm(
      `Полностью стереть ${label} «${active.title}»?\n\nБудут удалены все сообщения, медиафайлы, участие и кэш. Восстановление невозможно.`,
    );
    if (!ok) return;
    setError(null);
    try {
      await api(`/api/messenger/chats/${active.id}`, { method: "DELETE" });
      clearGroupKeyCache(active.id);
      setChats((prev) => prev.filter((c) => c.id !== active.id));
      setMessages([]);
      setActiveId(null);
      setHeaderOpen(false);
      setMobilePane("list");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось стереть чат");
    }
  }

  async function sendText(e: FormEvent) {
    e.preventDefault();
    if (!active || !draft.trim()) return;
    setError(null);
    try {
      let payload: { ciphertext: string; nonce: string; keyEnvelope?: string };
      if (active.type === "GROUP") {
        const pass = getGroupKeyCache(active.id);
        if (!pass) throw new Error("Сначала вставьте ключ группы в шапке чата");
        payload = await encryptWithGroupKey(draft, pass, active.id);
      } else {
        const peer = active.members.find((m) => m.id !== user?.id);
        if (!peer?.publicKey) {
          throw new Error("У собеседника ещё нет E2EE-ключа — пусть войдёт и разблокирует шифрование");
        }
        payload = await encryptMessage(draft, peer.publicKey);
      }
      const data = await api<{ message: MessageDto }>(`/api/messenger/chats/${active.id}/messages`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const dec = await decryptBatch([data.message], active);
      setMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        const fresh = dec.filter((m) => !ids.has(m.id));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
      setDraft("");
      await refreshChats();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка отправки");
    }
  }

  async function sendImage(file: File) {
    if (!active) {
      setError("Сначала выберите чат");
      return;
    }
    setError(null);
    try {
      const webp = await compressImageToWebP(file);
      let enc: { encrypted: Blob; mediaKey: string; nonce: string };
      let textPayload: { ciphertext: string; nonce: string; keyEnvelope?: string };

      if (active.type === "GROUP") {
        const pass = getGroupKeyCache(active.id);
        if (!pass) throw new Error("Сначала вставьте ключ группы");
        enc = await encryptGroupBlob(webp, pass, active.id);
        textPayload = await encryptWithGroupKey("🖼 медиа", pass, active.id);
      } else {
        const peer = active.members.find((m) => m.id !== user?.id);
        if (!peer?.publicKey) {
          throw new Error("У собеседника ещё нет E2EE-ключа");
        }
        enc = await encryptDmBlob(webp, peer.publicKey);
        textPayload = await encryptMessage("🖼 медиа", peer.publicKey);
      }

      const form = new FormData();
      form.append("file", enc.encrypted, "media.bin");
      const up = await api<{ url: string }>("/api/media/upload", { method: "POST", body: form });

      const data = await api<{ message: MessageDto }>(`/api/messenger/chats/${active.id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          ...textPayload,
          mediaKey: enc.mediaKey,
          mediaUrl: up.url,
          mediaMime: "image/webp",
        }),
      });
      const dec = await decryptBatch([data.message], active);
      setMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        const fresh = dec.filter((m) => !ids.has(m.id));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
      await refreshChats();
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : "Ошибка загрузки медиа");
    }
  }

  function senderOf(id: string) {
    return active?.members.find((m) => m.id === id);
  }

  return (
    <div className="messenger-shell">
      {user && !e2eeReady && (
        <UnlockE2eeModal user={user} onUnlocked={() => setE2eeReady(true)} />
      )}
      <header className="panel messenger-topbar">
        <BrandMark size={56} withWordmark />
        <div className="messenger-topbar-actions">
          <span className="badge">{connected ? "Онлайн" : "Офлайн"}</span>
          <Link to="/profile" className="messenger-user-meta" title="Личный профиль">
            <Avatar src={user?.avatarUrl} name={user?.displayName} size={32} />
            <span className="messenger-user-name">
              {user?.displayName} · @{user?.handle}
            </span>
          </Link>
          {user?.isAdmin && (
            <Link className="btn btn-ghost" to="/admin">
              Админка
            </Link>
          )}
          <button className="btn btn-ghost" onClick={() => void logout()}>
            Выйти
          </button>
        </div>
      </header>

      {showCreateGroup && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 40,
            background: "rgba(0,0,0,0.55)",
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
          onClick={() => setShowCreateGroup(false)}
        >
          <form
            className="panel fade-up"
            onClick={(e) => e.stopPropagation()}
            onSubmit={createGroup}
            style={{ width: "min(420px, 100%)", padding: "1.25rem", display: "grid", gap: 12 }}
          >
            <h2 style={{ margin: 0, fontSize: "1.15rem" }}>Новая группа</h2>
            <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <label style={{ cursor: "pointer" }}>
                <Avatar src={groupAvatarPreview} name={groupTitle || "Г"} size={64} />
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void onPickGroupAvatar(f);
                    e.target.value = "";
                  }}
                />
              </label>
              <div style={{ flex: 1, color: "var(--text-muted)", fontSize: "0.85rem" }}>
                Нажмите на аватар, чтобы загрузить изображение группы
              </div>
            </div>
            <div className="field">
              <label>Название группы</label>
              <input
                className="input"
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder="Название"
                required
                autoFocus
              />
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-ghost" onClick={() => setShowCreateGroup(false)}>
                Отмена
              </button>
              <button className="btn btn-primary" disabled={creatingGroup || !groupTitle.trim()}>
                {creatingGroup ? "Создание…" : "Создать"}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="panel messenger-layout" data-pane={mobilePane}>
        <aside className="messenger-aside">
          <div style={{ padding: "0.85rem", borderBottom: "1px solid var(--border)", display: "grid", gap: 8 }}>
            <input
              className="input"
              placeholder="Поиск @handle"
              value={query}
              onChange={(e) => void search(e.target.value)}
            />
            {results.length > 0 && (
              <div style={{ display: "grid", gap: 6 }}>
                {results.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className="btn btn-ghost"
                    style={{ display: "flex", gap: 8, alignItems: "center", textAlign: "left" }}
                    onClick={() => void openDirect(u)}
                  >
                    <Avatar src={u.avatarUrl} name={u.displayName} size={28} />
                    <span>
                      {u.displayName} · @{u.handle}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <button className="btn btn-primary" type="button" onClick={() => setShowCreateGroup(true)}>
              Создать группу
            </button>
          </div>

          <div style={{ overflow: "auto", flex: 1, WebkitOverflowScrolling: "touch" }}>
            {chats.map((c) => (
              <button
                key={c.id}
                onClick={() => selectChat(c.id)}
                style={{
                  width: "100%",
                  textAlign: "left",
                  border: "none",
                  borderBottom: "1px solid var(--border)",
                  background: c.id === activeId ? "var(--accent-soft)" : "transparent",
                  padding: "0.85rem 1rem",
                  cursor: "pointer",
                  display: "flex",
                  gap: 10,
                  alignItems: "center",
                  minHeight: 64,
                }}
              >
                <Avatar src={c.avatarUrl} name={c.title} size={40} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {c.title}
                  </div>
                  <div style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>
                    {c.type === "GROUP" ? "Группа" : "Личный"}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </aside>

        <section className="messenger-chat">
          <div style={{ borderBottom: "1px solid var(--border)" }}>
            <div
              style={{
                width: "100%",
                padding: "0.75rem 1rem",
                display: "flex",
                gap: "0.65rem",
                alignItems: "center",
              }}
            >
              <button
                type="button"
                className="messenger-back"
                aria-label="К списку чатов"
                onClick={() => setMobilePane("list")}
              >
                ←
              </button>
              <button
                type="button"
                onClick={() => active && setHeaderOpen((v) => !v)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: "none",
                  background: "transparent",
                  padding: 0,
                  display: "flex",
                  gap: "0.75rem",
                  alignItems: "center",
                  cursor: active ? "pointer" : "default",
                  textAlign: "left",
                  color: "inherit",
                }}
              >
                {active ? (
                  <Avatar src={active.avatarUrl} name={active.title} size={42} />
                ) : (
                  <Avatar name="?" size={42} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 650,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {active?.title ?? "Выберите чат"}
                  </div>
                  {active && (
                    <div style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>
                      {active.type === "GROUP"
                        ? `${active.members.length} уч. · настройки`
                        : "Личный чат"}
                    </div>
                  )}
                </div>
              </button>
            </div>

            {headerOpen && active && (
              <div
                style={{
                  padding: "0 1rem 1rem",
                  display: "grid",
                  gap: 10,
                  borderTop: "1px solid var(--border)",
                  paddingTop: 12,
                }}
              >
                {isGroup && (
                  <>
                    {isCreator && groupKey && (
                      <div>
                        <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 4 }}>
                          Ключ дешифровки группы (скопируйте и отправьте участнику в личку)
                        </div>
                        <div className="stack-row">
                          <input className="input" readOnly value={groupKey} style={{ fontFamily: "var(--mono)", fontSize: "0.85rem" }} />
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => void navigator.clipboard.writeText(groupKey)}
                          >
                            Копировать
                          </button>
                        </div>
                      </div>
                    )}

                    {!groupKey && (
                      <div>
                        <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 4 }}>
                          Вставьте ключ группы, чтобы видеть сообщения
                        </div>
                        <div className="stack-row">
                          <input
                            className="input"
                            placeholder="Ключ группы"
                            value={groupKeyInput}
                            onChange={(e) => setGroupKeyInput(e.target.value)}
                          />
                          <button type="button" className="btn btn-primary" onClick={applyGroupKey}>
                            Применить
                          </button>
                        </div>
                      </div>
                    )}

                    {groupKey && !isCreator && (
                      <div style={{ fontSize: "0.85rem", color: "var(--success)" }}>
                        Ключ применён — история и новые сообщения расшифровываются
                      </div>
                    )}

                    {isCreator && (
                      <div>
                        <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 6 }}>
                          Добавить участников по @handle
                        </div>
                        <input
                          className="input"
                          placeholder="@username"
                          value={memberQuery}
                          onChange={(e) => void searchMembers(e.target.value)}
                        />
                        {memberResults.length > 0 && (
                          <div style={{ marginTop: 6, display: "grid", gap: 4 }}>
                            {memberResults.map((u) => (
                              <button
                                key={u.id}
                                type="button"
                                className="btn btn-ghost"
                                style={{ display: "flex", gap: 8, alignItems: "center" }}
                                onClick={() => void addMember(u)}
                              >
                                <Avatar src={u.avatarUrl} name={u.displayName} size={24} />
                                Добавить @{u.handle}
                              </button>
                            ))}
                          </div>
                        )}
                        <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6 }}>
                          {active.members.map((m) => (
                            <span key={m.id} className="badge" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                              <Avatar src={m.avatarUrl} name={m.displayName} size={18} />
                              @{m.handle}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {!isGroup && (
                  <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>
                    Участники:{" "}
                    {active.members.map((m) => `@${m.handle}`).join(", ")}
                  </div>
                )}

                {(!isGroup || isCreator) && (
                  <button type="button" className="btn btn-danger" onClick={() => void wipeChat()}>
                    Стереть чат полностью
                  </button>
                )}
                {isGroup && !isCreator && (
                  <div style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>
                    Полное стирание группы доступно только создателю
                  </div>
                )}
              </div>
            )}
          </div>

          <div
            style={{
              overflow: "auto",
              padding: "1rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.65rem",
              WebkitOverflowScrolling: "touch",
            }}
          >
            {messages.map((m) => {
              const mine = m.senderId === user?.id;
              const sender = senderOf(m.senderId);
              return (
                <div key={m.id} className={`msg-bubble-row${mine ? " is-mine" : ""}`}>
                  {!mine && <Avatar src={sender?.avatarUrl} name={sender?.displayName} size={28} />}
                  <div
                    style={{
                      padding: "0.7rem 0.85rem",
                      borderRadius: 14,
                      background: mine ? "rgba(139,92,246,0.28)" : "rgba(255,255,255,0.06)",
                      border: "1px solid var(--border)",
                      minWidth: 0,
                    }}
                  >
                    {!mine && isGroup && (
                      <div style={{ fontSize: "0.75rem", color: "var(--accent-2)", marginBottom: 4 }}>
                        {sender?.displayName || sender?.handle}
                      </div>
                    )}
                    <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{m.plain}</div>
                    {m.mediaPreview && (
                      <a href={m.mediaPreview} download="image.webp">
                        <img
                          src={m.mediaPreview}
                          alt="медиа"
                          style={{ marginTop: 8, maxWidth: "100%", borderRadius: 10 }}
                        />
                      </a>
                    )}
                    <div style={{ marginTop: 4, fontSize: "0.7rem", color: "var(--text-muted)" }}>
                      {new Date(m.createdAt).toLocaleTimeString("ru-RU")}
                    </div>
                  </div>
                </div>
              );
            })}
            {!active && (
              <div style={{ margin: "auto", color: "var(--text-muted)", textAlign: "center", padding: "1rem" }}>
                Выберите чат или найдите @handle
              </div>
            )}
          </div>

          <form onSubmit={sendText} className="messenger-composer">
            <label
              className="btn btn-ghost"
              style={{ cursor: active ? "pointer" : "not-allowed", opacity: active ? 1 : 0.5 }}
            >
              Медиа
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={!active}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void sendImage(f);
                  e.target.value = "";
                }}
              />
            </label>
            <input
              className="input"
              placeholder={active ? "Сообщение…" : "Сначала выберите чат"}
              value={draft}
              disabled={!active}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button className="btn btn-primary" disabled={!active || !draft.trim()} aria-label="Отправить">
              <span className="composer-send-label">Отправить</span>
              <span className="composer-send-icon">↑</span>
            </button>
            {error && (
              <div className="badge badge-danger" style={{ gridColumn: "1 / -1" }}>
                {error}
              </div>
            )}
          </form>
        </section>
      </div>
    </div>
  );
}
