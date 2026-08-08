# LOGOS

Защищённый веб-мессенджер с end-to-end шифрованием. Приватные ключи живут только в браузере; на сервере — ciphertext, публичные ключи и метаданные.

Подробная архитектура и модель угроз: [`SPEC.md`](./SPEC.md).

---

## Стек

| Слой | Технологии |
|------|------------|
| **Клиент** | React 18, Vite, TypeScript, Web Crypto API (ECDH P-256, AES-GCM, PBKDF2) |
| **Сервер** | Node.js, Express, TypeScript, WebSocket |
| **Данные** | Prisma · PostgreSQL (облако) / SQLite (локально) · Redis (кэш чатов) |
| **Медиа** | WebP на клиенте → шифрование → upload ciphertext |
| **Инфра** | Docker Compose, Nginx (опционально HTTPS), pnpm monorepo |

Монорепозиторий:

```
apps/web          — UI (LOGOS)
apps/server       — API + WebSocket + раздача собранного UI
packages/shared   — общие типы и политика паролей
```

---

## Как запустить на облачном сервере

Нужен VPS с **Docker** и **Docker Compose v2** (≈1 GB RAM). Порт **4000** должен быть открыт (или 80/443 при HTTPS).

### 1. Клонировать и настроить секреты

```bash
git clone https://github.com/dizix-x/web-messenger.git
cd web-messenger
cp .env.example .env
nano .env   # или любой редактор
```

Обязательно задайте свои значения (не оставляйте дефолты в проде):

```env
JWT_SECRET=<длинная_случайная_строка>
ADMIN_BOOTSTRAP_LOGIN=admin
ADMIN_BOOTSTRAP_PASSWORD=<сильный_пароль>
POSTGRES_PASSWORD=<сильный_пароль>
APP_PORT=4000
```

### 2. Поднять стек одной командой

```bash
docker compose up -d --build
```

Поднятся PostgreSQL, Redis и приложение. UI отдаётся самим API.

### 3. Открыть в браузере

| Что | URL |
|-----|-----|
| Приложение | `http://ВАШ_IP:4000` |
| Health-check | `http://ВАШ_IP:4000/health` |
| Админ | логин/пароль из `.env` (`ADMIN_BOOTSTRAP_*`) |

Данные сохраняются в Docker volumes: Postgres, Redis, зашифрованные uploads.

### HTTPS (по желанию)

```bash
# положите fullchain.pem и privkey.pem в docker/certs/
# при необходимости включите TLS-блок в docker/nginx.conf
docker compose --profile edge up -d --build
```

Nginx слушает 80/443, приложение остаётся на внутреннем порту 4000.

### Обновление

```bash
git pull
docker compose up -d --build
```

Больше деталей: [`DEPLOY.md`](./DEPLOY.md).

---

## Локальная разработка

```bash
cp .env.example .env
pnpm install
pnpm --filter @messenger/shared build
pnpm --filter @messenger/server db:generate
pnpm --filter @messenger/server db:push
pnpm dev
```

Локально — **SQLite** (`file:./dev.db`). В Docker — **PostgreSQL**.

- UI (Vite): http://localhost:5173  
- API: http://localhost:4000  
- Bootstrap-админ: `admin` / `admin-change-me` (смените в `.env`)

---

## Основные сценарии

1. Админ → **Дать доступ** → временный логин/пароль  
2. Пользователь входит → **Setup Profile** (`@handle`, пароль)  
3. Поиск только по `@handle`, чат с клиентским E2EE  
4. Неудачный логин с не-loopback IP → blacklist + алерт админу  

Логотип: `apps/web/public/logo.png`.
