# syntax=docker/dockerfile:1

ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-slim AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable
WORKDIR /app

FROM base AS dependencies

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --prod --frozen-lockfile

FROM base AS runtime

ENV NODE_ENV="production"
ENV PORT="44100"

COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.json ./
COPY app ./app
COPY public ./public
COPY server.node.ts ./server.node.ts

RUN chmod -R a-w /app

USER node
EXPOSE 44100
STOPSIGNAL SIGTERM

CMD ["node", "--import", "remix/node-tsx", "server.node.ts"]
