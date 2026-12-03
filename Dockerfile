# Homelab Atlas - container image
FROM node:22-alpine

# git: optional "save every change as a git commit" feature. tini: clean shutdown.
RUN apk add --no-cache git tini

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY web ./web
COPY examples ./examples
COPY agent ./agent
COPY LICENSE README.md ./

# /data   = your homelab map (YAML files, can be a private git repo)
# /config = secrets (encrypted), users, logs, metrics - back this up, never publish it
RUN mkdir -p /data /config /app/.demo && chown -R node:node /data /config /app/.demo

ENV NODE_ENV=production \
    ATLAS_HOST=0.0.0.0 \
    ATLAS_PORT=8080 \
    ATLAS_DATA_DIR=/data \
    ATLAS_CONFIG_DIR=/config \
    ATLAS_IN_DOCKER=1

USER node
EXPOSE 8080
VOLUME ["/data", "/config"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server/index.js"]
