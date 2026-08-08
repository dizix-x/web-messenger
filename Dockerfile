# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apk add --no-cache libc6-compat
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/
COPY apps/server/package.json ./apps/server/
COPY packages/shared/package.json ./packages/shared/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# Cloud image uses PostgreSQL schema
RUN cp apps/server/prisma/schema.postgres.prisma apps/server/prisma/schema.prisma \
 && pnpm --filter @messenger/shared build \
 && pnpm --filter @messenger/server exec prisma generate \
 && pnpm --filter @messenger/server build \
 && pnpm --filter @messenger/web build

FROM base AS runner
RUN apk add --no-cache wget
ENV NODE_ENV=production
ENV PORT=4000
ENV HOST=0.0.0.0
ENV WEB_DIST=/app/apps/web/dist
ENV UPLOADS_DIR=/app/apps/server/uploads
WORKDIR /app

COPY --from=build /app /app
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh \
 && mkdir -p /app/apps/server/uploads

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1

ENTRYPOINT ["/entrypoint.sh"]
