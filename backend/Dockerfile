FROM golang:1.27.4-alpine AS goanime
RUN apk add --no-cache git
WORKDIR /goanime
RUN git clone --depth 1 --branch v2.0.3 https://github.com/alvarorichard/GoAnime.git . \
    && test "$(git rev-parse HEAD)" = "34fc27d8369673cd918c9571b6ed9b8526ee0169"
COPY goanime-vps/ ./cmd/flixhome-goanime/
RUN git apply ./cmd/flixhome-goanime/worker.patch \
    && CGO_ENABLED=0 go build -trimpath -o /flixhome-goanime ./cmd/flixhome-goanime

FROM node:22-alpine

RUN apk add --no-cache ffmpeg
COPY --from=goanime /flixhome-goanime /usr/local/bin/flixhome-goanime
COPY --from=goanime /goanime/LICENSE /usr/share/licenses/flixhome-goanime/LICENSE

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 3001

CMD ["node", "src/index.js"]
