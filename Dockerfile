FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@11.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ patches/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY src/ src/
COPY scripts/ scripts/
COPY public/ public/
COPY index.html tsconfig.json vite.config.ts LICENSE ./
RUN pnpm build && pnpm prune --prod --ignore-scripts

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PIVERT_LISTEN=0.0.0.0 PIVERT_DATA_DIR=/data
COPY --from=build /app/node_modules/ node_modules/
COPY --from=build /app/dist/ dist/
COPY --from=build /app/src/ src/
COPY server/ server/
COPY scripts/account.mjs scripts/pivert.mjs scripts/releve.py scripts/
COPY package.json LICENSE ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4310
CMD ["node","server/index.mjs"]
