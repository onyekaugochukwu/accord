# Build the frontend and compile the server
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json .npmrc ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

# Runtime: only the server's production dependencies are installed.
FROM node:22-bookworm-slim
WORKDIR /app
# rclone sends the off-site backups. The slim Node image has no system certificates, which it needs.
COPY --from=rclone/rclone:1.76.1 /usr/local/bin/rclone /usr/local/bin/rclone
COPY --from=rclone/rclone:1.76.1 /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV NODE_ENV=production \
    RCLONE_CONFIG=/app/data/rclone/rclone.conf \
    PORT=3000 \
    DATA_DIR=/app/data \
    WEB_DIST=/app/web/dist

COPY server/package.json ./server/package.json
# The built-in embedding model's runtime ships every platform's build; keep only this one (~48 MB instead of ~300 MB).
RUN cd server && npm install --omit=dev --no-audit --no-fund \
 && cd node_modules/onnxruntime-node/bin/napi-v6 && rm -rf darwin win32 \
 && find linux -mindepth 1 -maxdepth 1 ! -name "$(node -p process.arch)" -exec rm -rf {} +
# New and unconfigured workspaces use the built-in embedding model (downloaded on first use, ~35 MB, into /app/data/models).
ENV ACCORD_DEFAULT_EMBEDDINGS=builtin

COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/scripts ./server/scripts
COPY --from=build /app/web/dist ./web/dist

RUN mkdir -p /app/data && chown -R node:node /app
USER node

VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/index.js"]
