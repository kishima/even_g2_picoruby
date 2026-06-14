# Dev/build environment (so you don't need Node on the host).
FROM node:20-bookworm-slim

WORKDIR /app

# Install deps first for layer caching
COPY app/package.json app/package-lock.json ./
RUN npm ci

# App source (overwritten by the bind mount in dev)
COPY app/ ./

# Vite dev server (vite.config.ts: host:true / port 5173)
EXPOSE 5173

CMD ["npm", "run", "dev"]
