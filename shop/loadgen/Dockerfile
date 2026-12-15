FROM node:24-alpine

WORKDIR /app

# No packages to install: only the built-in fetch of Node.js is used
COPY package.json ./
COPY src ./src

ENV NODE_ENV=production

# Do not run as root
USER node

# Settings like ORDERS_URL come from outside (docker compose)
CMD ["node", "src/index.js"]
