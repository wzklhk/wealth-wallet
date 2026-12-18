FROM node:24-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY shared/ /app/shared/
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV APP_MODE=server BACKEND_TYPE=node FRONTEND_HOST=0.0.0.0 APP_ENV=server
ENV WEALTH_WALLET_ENV_FILE=/app/data/.env
RUN groupadd -r wallet && useradd --no-log-init -m -r -g wallet wallet \
    && install -d -o wallet -g wallet /app/data /app/backups
COPY shared/ ./shared/
COPY backend/node/ ./backend/node/
RUN npm --prefix backend/node ci --include=dev --no-audit --no-fund \
    && chown wallet:wallet /app/backend/node/node_modules
COPY frontend/run.mjs frontend/mode.mjs ./frontend/
COPY scripts/run.mjs scripts/run-args.mjs ./scripts/
COPY --from=frontend /app/dist/server /app/dist/server
USER wallet
EXPOSE 8888
CMD ["node", "scripts/run.mjs", "start"]
