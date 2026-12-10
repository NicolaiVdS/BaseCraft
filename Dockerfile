# BaseCraft web server (stage G): serves one published .basecraftr to browsers. See docs/web.md.
#   docker build --build-arg VERSION=0.9.3 -t basecraft-web .
# Nothing secret is baked in: the published base, the config file, the users file and the audit log live in the /data volume;
# the service account's password comes in the environment (BASECRAFT_WEB_DB_PASSWORD).
FROM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
# no install scripts: electron's binary is not needed to bundle the web build
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build:web

FROM node:24-slim
ARG VERSION=0.0.0
ENV BASECRAFT_VERSION=$VERSION NODE_ENV=production
COPY --from=build /src/out-web/server /app/server
COPY --from=build /src/out-web/client /app/client
COPY --from=build /src/build/python /app/python
# /data: the working folder (the audit log, the users file and the token file default to it); owned by the unprivileged user `node` (uid 1000)
RUN mkdir /data && chown node:node /data
WORKDIR /data
USER node
VOLUME /data
EXPOSE 8080
# /healthz answers whatever the Host header says and needs no sign-in; the port is `port` of /data/config.json, else BASECRAFT_HEALTH_PORT (set it when --port is on the command line), else 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3   CMD ["node", "-e", "let p = process.env.BASECRAFT_HEALTH_PORT; try { p ||= require('/data/config.json').port; } catch {} fetch('http://127.0.0.1:' + (p || 8080) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "/app/server/main.mjs"]
CMD ["--host", "0.0.0.0", "--python", "/app/python", "--config", "/data/config.json"]
