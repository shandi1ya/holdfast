# Holdfast: no dependencies to install, just Node.js 22+
# Build from the repository root:  docker build -f deploy/Dockerfile -t holdfast .
FROM node:22-alpine
WORKDIR /app
COPY . .
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 TRUST_PROXY=true
RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/healthz || exit 1
CMD ["node", "server/index.js"]
