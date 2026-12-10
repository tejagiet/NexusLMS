# Stage 1: Build frontend (Vite) and backend (TypeScript)
FROM node:22-slim AS builder
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json tsconfig.server.json tsconfig.client.json vite.config.mts index.html ./
COPY src ./src
COPY database ./database
COPY scripts ./scripts

RUN pnpm build

# Stage 2: Minimal production runtime
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile && pnpm store prune

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/database ./database
COPY --from=builder /app/scripts/start-prod.mjs ./scripts/start-prod.mjs

RUN mkdir -p /app/media-data/objects && chown -R node:node /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "scripts/start-prod.mjs"]
