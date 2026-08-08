# Logos — Web-Messenger with E2EE

Secure messenger + admin suite per [`SPEC.md`](./SPEC.md).

## Stack

- **Web:** React + Vite + Web Crypto API
- **Server:** Express + TypeScript + Prisma + PostgreSQL + Redis + WebSockets
- **Deploy:** Docker Compose (API serves the built UI)

## Cloud deploy

See **[DEPLOY.md](./DEPLOY.md)** — one command:

```bash
cp .env.example .env   # set JWT_SECRET + admin password
docker compose up -d --build
# → http://SERVER_IP:4000
```

## Local development

```bash
export PATH="$HOME/.local/node/bin:$PATH"

cp .env.example .env
pnpm install
pnpm --filter @messenger/shared build
pnpm --filter @messenger/server db:generate
pnpm --filter @messenger/server db:push
pnpm dev
```

Local DB is **SQLite** (`file:./dev.db`). Cloud Docker uses **PostgreSQL** (`schema.postgres.prisma`).

- App (Vite): http://localhost:5173  
- API: http://localhost:4000  
- Admin bootstrap: `admin` / `admin-change-me` (change in `.env`)

## Flows

1. Admin → **Дать доступ** → copy temp login/password  
2. User logs in → **Setup Profile** (`@handle`, password)  
3. Search `@handle`, chat with client-side encryption  
4. Failed logins auto-blacklist IP; admin sees live `[SECURITY]` alert  

Logo: `apps/web/public/logo.png`.
