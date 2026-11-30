FROM golang:1.27.4-alpine AS goanime
RUN apk add --no-cache git
WORKDIR /goanime
RUN git clone --depth 1 --branch v2.0.3 https://github.com/alvarorichard/GoAnime.git . \
    && test "$(git rev-parse HEAD)" = "34fc27d8369673cd918c9571b6ed9b8526ee0169"
COPY backend/goanime-vps/ ./cmd/flixhome-goanime/
RUN git apply ./cmd/flixhome-goanime/worker.patch \
    && CGO_ENABLED=0 go build -trimpath -o /flixhome-goanime ./cmd/flixhome-goanime

# ---- Stage 1: Build Next.js ----
FROM node:22-alpine AS builder

WORKDIR /build

COPY frontend/package*.json ./
RUN npm install

COPY frontend/ ./

RUN npm run build

# ---- Stage 2: Runner (frontend + backend juntos) ----
FROM node:22-alpine AS runner

WORKDIR /app

RUN apk add --no-cache ffmpeg && npm install -g pm2
COPY --from=goanime /flixhome-goanime /usr/local/bin/flixhome-goanime
COPY --from=goanime /goanime/LICENSE /usr/share/licenses/flixhome-goanime/LICENSE

# Backend
COPY backend/package*.json ./backend/
RUN cd backend && npm install --omit=dev
COPY backend/ ./backend/

# Frontend (standalone) — o build standalone do Next.js NÃO inclui a pasta
# public/ sozinho, precisa copiar manualmente ou os arquivos estáticos
# (favicon, cast-receiver.html, etc.) dão 404 em produção mesmo existindo
# no repo.
COPY --from=builder /build/.next/standalone ./frontend/
COPY --from=builder /build/.next/static ./frontend/.next/static
COPY --from=builder /build/public ./frontend/public

# PM2 config
COPY ecosystem.config.js ./

EXPOSE 80

CMD ["pm2-runtime", "ecosystem.config.js"]
