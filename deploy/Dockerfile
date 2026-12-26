# Build at the repository root with docker build -f deploy/Dockerfile -t holdfast .
FROM node:26-alpine
WORKDIR /app
RUN apk add --no-cache restic clamav && mkdir -p /data && chown node:node /data
COPY package*.json ./
RUN npm ci --ignore-scripts --omit=dev
COPY server ./server
COPY public ./public
COPY scripts/vendor.js ./scripts/vendor.js
RUN node scripts/vendor.js
COPY scripts/restore.js ./scripts/restore.js
ENV NODE_ENV=production HOLDFAST_CONTAINER=1 HOST=0.0.0.0 DATA_DIR=/data PORT=3000 TRUST_PROXY=1 DEMO_MODE=false
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/healthz || exit 1
CMD ["node", "server/index.js"]
