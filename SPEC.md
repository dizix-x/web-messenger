# System Architecture & Technical Specification: Web-Messenger with E2EE

## 1. High-Level Architecture

Two client contours over one API gateway:

- **Admin Suite** — user provisioning, status control, IP blacklist
- **Messenger Core** — E2EE chats, client-side keys, encrypted media

```
Client: Admin Panel | Messenger UI + Web Crypto API
                | HTTPS / WSS
Server: API Gateway & Auth → PostgreSQL | S3 | Redis (IP)
```

## 2. Security

- **DM E2EE:** ECDH P-256 + AES-256-GCM (Web Crypto). Private keys in IndexedDB, wrapped with PBKDF2 (310k) from account password. Never sent to server. Message AES keys wrapped via ECDH for recipient + sender (`keyEnvelope` JSON).
- **Groups:** AES-256-GCM from PBKDF2(passphrase, chatId); passphrase in `sessionStorage` only.
- **Passwords:** bcrypt cost 13; min 12 chars + complexity; client checks Have I Been Pwned (k-anonymity).
- **Single device:** one active `session_id`; new login invalidates previous session (WS `LOGOUT`).
- **IP lock:** failed auth → Redis log → immediate blacklist + admin WS alert `[SECURITY] IP … blocked`.

## 3. Modules

### Admin Suite
- Provision invite (`temp_login` / `temp_password`, `PENDING`)
- Status: `ACTIVE` | `BLOCKED` | `TERMINATED` (block clears sessions; terminate hard-deletes the user and purges their DMs, group memberships, and messages)
- IP blacklist table + Unblock

### Messenger Core
- First login → Setup Profile (login, password, `@handle`, display name) → keygen → `ACTIVE`
- Search by `@handle` only; DM + group rooms
- Media: Canvas WebP compress → client encrypt → S3 → decrypt in memory (Blob URL)
- Message cache: last 200 msgs per chat in Redis (30 min TTL; in-memory fallback) for DIRECT + GROUP
- Full chat wipe (`DELETE /chats/:id`): messages, media, members, chat row, cache; DM any member, GROUP creator only

## 4. Stack (this repo)

| Layer | Choice |
|-------|--------|
| Web | React + Vite + TypeScript |
| API | Express + TypeScript + Prisma |
| Realtime | `ws` WebSockets |
| DB | PostgreSQL |
| Cache / IP | Redis (messages + IP blacklist; in-memory fallback) |
| Object storage | Local volume (`uploads/`) |
| Deploy | Docker Compose (API serves Vite build) |

## 5. Roadmap status

1. Auth & Admin API  
2. Onboarding + Web Crypto key storage  
3. WebSockets & E2EE DMs  
4. Group pre-shared keys  
5. Media pipeline  
6. Single-device lockdown  
