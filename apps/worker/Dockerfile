# CashPick worker (BullMQ batch jobs). Also used for one-off DB tasks:
#   docker compose run --rm worker db-migrate
#   docker compose run --rm worker admin-add <email> operator
# Build context: repository root.  docker build -f apps/worker/Dockerfile .
FROM node:22-slim
LABEL app=cashpick org.opencontainers.image.source=https://github.com/jungilmoon/coupang-partners-automation
RUN corepack enable
WORKDIR /repo
COPY . .
# Only the worker and its workspace packages (no web/Next.js), runtime deps only (tsx is one):
# the production server has little disk space.
RUN pnpm install --frozen-lockfile --prod --filter "worker..." --filter "@repo/db..." --filter "@repo/alerts..." \
 && rm -rf /root/.local/share/pnpm/store /root/.cache \
 && printf '#!/bin/sh\ncd /repo/packages/db && exec ./node_modules/.bin/tsx src/scripts/migrate.ts\n' > /usr/local/bin/db-migrate \
 && printf '#!/bin/sh\ncd /repo/packages/db && exec ./node_modules/.bin/tsx src/scripts/add-admin.ts "$@"\n' > /usr/local/bin/admin-add \
 && printf '#!/bin/sh\ncd /repo/packages/alerts && exec ./node_modules/.bin/tsx src/scripts/telegram-check.ts "$@"\n' > /usr/local/bin/telegram-check \
 && chmod +x /usr/local/bin/db-migrate /usr/local/bin/admin-add /usr/local/bin/telegram-check \
 && chown -R node:node /repo
ENV NODE_ENV=production
USER node
WORKDIR /repo/apps/worker
CMD ["./node_modules/.bin/tsx", "src/index.ts"]
