FROM node:22-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
ENV PYTHONPATH=/app/backend PYTHONUNBUFFERED=1 APP_HOST=0.0.0.0 APP_ENV=server
ENV WEALTH_WALLET_ENV_FILE=/app/data/.env
RUN groupadd -r wallet && useradd --no-log-init -m -r -g wallet wallet \
    && install -d -o wallet -g wallet /app/data /app/backups
COPY backend/ /app/backend/
RUN pip install --no-cache-dir /app/backend
COPY --from=frontend /app/frontend/dist /app/frontend/dist
USER wallet
EXPOSE 8888
CMD ["sh", "-c", "alembic -c backend/alembic.ini upgrade head && exec python -m app.start"]
