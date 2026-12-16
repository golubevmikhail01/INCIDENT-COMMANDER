FROM node:24-alpine

WORKDIR /app

# Install packages first, so Docker can reuse this layer when only code changes
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src

# The release: version number and (for failure #3) the bug switch are baked into
# the image. A restart keeps them; only another image (a rollback) changes them.
ARG APP_VERSION=1.0
ARG BUG_MODE=0
ENV APP_VERSION=$APP_VERSION
ENV BUG_MODE=$BUG_MODE

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Do not run as root
USER node

# Settings like MONGO_URL come from outside (docker compose)
CMD ["node", "src/index.js"]
