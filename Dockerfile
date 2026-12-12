# syntax=docker/dockerfile:1

# Built for the Raspberry Pi, so always build for the target platform:
#   docker buildx build --platform linux/arm64 ...
# scripts/build.sh does that and saves the image as a tarball.

# ---- dependencies ----
FROM node:22-alpine AS deps
WORKDIR /app
# better-sqlite3 is a native addon: it needs a toolchain when no prebuilt
# binary exists for this platform.
RUN apk add --no-cache python3 make g++ libc6-compat
COPY package.json package-lock.json ./
RUN npm ci

# ---- build ----
FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- runtime ----
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Inside the container the database belongs on the mounted volume. Override it
# in the environment if the volume is mounted somewhere else.
ENV DATABASE_PATH=/app/data/chesscoach.db

RUN apk add --no-cache libc6-compat wget \
 && addgroup -g 1001 -S nodejs \
 && adduser -S -u 1001 -G nodejs nextjs

# "output: standalone" emits a server bundle with only the traced modules,
# which includes better-sqlite3 and the small stockfish.js engines.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

RUN mkdir -p /app/data && chown -R nextjs:nodejs /app/data

USER nextjs
EXPOSE 3000
VOLUME ["/app/data"]

# The health route touches the database and reports the engine pool, so a
# passing check means the whole stack is actually up.
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD wget --quiet --spider http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
