# Deploy Logos messenger on a cloud VPS

## Requirements

- Docker + Docker Compose v2
- Open ports **4000** (or 80/443 with nginx profile)
- ~1 GB RAM recommended

## Quick deploy

```bash
git clone https://github.com/dizix-x/web-messenger.git
cd web-messenger
cp .env.example .env
# edit secrets:
#   JWT_SECRET=...
#   ADMIN_BOOTSTRAP_PASSWORD=...
#   POSTGRES_PASSWORD=...

docker compose up -d --build
```

Open: `http://YOUR_SERVER_IP:4000`  
Health: `http://YOUR_SERVER_IP:4000/health`  
Admin: login/password from `.env` (`ADMIN_BOOTSTRAP_*`)

Data persists in Docker volumes: Postgres, Redis, `uploads`.

## HTTPS (optional)

```bash
# place fullchain.pem + privkey.pem into docker/certs/
# then enable TLS block in docker/nginx.conf
docker compose --profile edge up -d --build
```

App stays on internal port 4000; nginx publishes 80/443.

## Environment

| Variable | Purpose |
|----------|---------|
| `JWT_SECRET` | Session signing (required in production) |
| `ADMIN_BOOTSTRAP_LOGIN` / `PASSWORD` | First admin account |
| `DATABASE_URL` | Set automatically inside Compose |
| `REDIS_URL` | Set automatically inside Compose |
| `CLIENT_ORIGIN` | `same` when UI is served by the API; or `https://domain` |
| `APP_PORT` | Host port mapped to container `4000` |

## Local development (without full app container)

```bash
docker compose up -d postgres redis
cp .env.example .env
pnpm install
pnpm --filter @messenger/shared build
pnpm --filter @messenger/server db:generate
pnpm --filter @messenger/server db:push
pnpm dev
```

Web: http://localhost:5173 · API: http://localhost:4000

## Update

```bash
git pull
docker compose up -d --build
```
