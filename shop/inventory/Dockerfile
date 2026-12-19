FROM node:24-alpine

WORKDIR /app

# Install packages first, so Docker can reuse this layer when only code changes
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src

# Version of the release, shown in /health and in the metrics (app_info, version label).
ARG APP_VERSION=1.0
ENV APP_VERSION=$APP_VERSION

ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001

# Do not run as root
USER node

# Settings like DATABASE_URL come from outside (docker compose)
CMD ["node", "src/index.js"]
