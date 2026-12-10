# Игровой сервер Supermarket Paradise (этап 17д). Клиент — отдельно, на Cloudflare Pages (npm run build:pages).
# Серверу нужен общий код игры из client/src: та же симуляция, что у клиента (ADR-006).
#   docker compose -f deploy/docker-compose.yml up -d --build
FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server/*.mjs ./server/
COPY client/src ./client/src

# Снимки магазинов — в томе /data (переживают пересборку и перезапуск).
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node

EXPOSE 8081
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8081/ > /dev/null || exit 1

# SIGTERM (docker stop) — технический перезапуск: снимки комнат, игроки возвращаются сами (14г).
CMD ["node", "server/index.mjs", "--port", "8081", "--data", "/data"]
