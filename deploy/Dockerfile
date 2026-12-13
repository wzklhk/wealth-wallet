FROM node:24-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV APP_HOST=0.0.0.0 APP_ENV=server
ENV WEALTH_WALLET_ENV_FILE=/app/data/.env
RUN groupadd -r wallet && useradd --no-log-init -m -r -g wallet wallet \
    && install -d -o wallet -g wallet /app/data /app/backups
COPY backend/package*.json ./backend/
RUN npm --prefix backend ci --omit=dev --no-audit --no-fund
COPY backend/src/ ./backend/src/
COPY --from=frontend /app/frontend/dist /app/frontend/dist
USER wallet
EXPOSE 8888
CMD ["node", "backend/src/start.js"]
