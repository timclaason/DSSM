# DSSM in a container. Everything worth keeping (the database and secret.key)
# lives in the /data volume.
#
#   docker build -t dssm .
#   docker run -d -p 3030:3030 -v dssm-data:/data --name dssm dssm
#
# For a public site, use docker-compose.yml instead: it puts Caddy in front for HTTPS.

FROM node:24-trixie-slim

ENV NODE_ENV=production \
    PORT=3030 \
    HOST=0.0.0.0 \
    DSSM_DB=/data/dssm.db3

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY index.js knexfile.js ./
COPY migrations ./migrations
COPY src ./src
COPY public ./public
COPY scripts ./scripts

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3030

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# node itself is PID 1 and handles SIGTERM, so `docker stop` shuts down cleanly.
CMD ["node", "index.js"]
