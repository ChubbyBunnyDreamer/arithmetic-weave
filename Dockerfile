# syntax=docker/dockerfile:1

# Build with the same Node major version documented in README.md.
FROM node:22-alpine AS build
WORKDIR /app

# Install exact dependencies first so source edits reuse Docker's layer cache.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# Nginx is small, stable, and serves the static Vite output on any host OS.
FROM nginx:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget --quiet --spider http://127.0.0.1/ || exit 1
