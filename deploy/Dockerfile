FROM node:24-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY VERSION /app/VERSION
COPY frontend/ ./
COPY shared/ /app/shared/
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV APP_MODE=server BACKEND_TYPE=node BACKEND_HOST=0.0.0.0 BACKEND_PORT=8888 APP_ENV=server WEALTH_WALLET_SERVE_WEB=1
ENV WEALTH_WALLET_ENV_FILE=/app/data/.env
RUN groupadd -r wallet && useradd --no-log-init -m -r -g wallet wallet \
    && install -d -o wallet -g wallet /app/data /app/backups
COPY VERSION ./VERSION
COPY shared/ ./shared/
COPY backend/node/ ./backend/node/
RUN npm --prefix backend/node ci --omit=dev --install-links --no-audit --no-fund
COPY --from=frontend /app/dist/server /app/dist/server
USER wallet
EXPOSE 8888
CMD ["node", "--experimental-strip-types", "backend/node/src/start.ts"]
