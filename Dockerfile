# syntax=docker/dockerfile:1

# --- Stage 1: Build client SPA and prune to production dependencies ---
FROM node:22-slim AS builder
WORKDIR /app

COPY package.json ./
RUN npm install --include=dev

COPY . .
RUN npm run build && npm prune --omit=dev

# --- Stage 2: Minimal production runtime (Node 22 native TS execution) ---
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server ./server
COPY --from=builder /app/src/shared ./src/shared

EXPOSE 8080

CMD ["node", "server.ts"]
