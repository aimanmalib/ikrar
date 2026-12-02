# Ikrar demo: the Node server (page, evidence, live eth_call checks). Built by deploy/deploy.sh from a clean
# `git archive` of HEAD, so untracked files (state/, keys) never reach the image.
FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile && pnpm store prune
COPY chain ./chain
COPY server ./server
COPY web ./web
COPY config ./config
COPY evidence ./evidence
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "--import", "tsx", "server/main.ts"]
