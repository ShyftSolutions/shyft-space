# Shyft Office: one image that serves the built client and the WebSocket + HTTP server.
# Build:  docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t shyft-office .
# With the free Quake files inside (downloaded and checked while building): add --build-arg WITH_QUAKE=1.
# The builder picks the platform (the machine's own by default; a build for another one names it on the command line).
# The base is pinned by its index digest (docker buildx imagetools inspect node:24-bookworm-slim); move it on purpose.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

# All dependencies, from the lockfile only.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# The browser client. `tsc` is not run here (it also covers tests/ and tools/, and is the merge gate).
FROM deps AS build
COPY index.html reservations.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY shared ./shared
RUN npx vite build

# The free Quake files, only with `--build-arg WITH_QUAKE=1`: the setup of `npm run quake:setup` (it fetches the pinned
# releases and checks every file). Left at 0, /quake stays an empty folder and nothing is downloaded. The folder is made
# in the same step that fills it, so the setup can move its finished copy into place.
FROM deps AS quake
ARG WITH_QUAKE=0
COPY tools/quake-setup.ts tools/quake-zip.ts ./tools/
COPY shared/quake.ts ./shared/quake.ts
RUN mkdir /quake && if [ "$WITH_QUAKE" = "1" ]; then QUAKE_DIR=/quake node --import tsx tools/quake-setup.ts; fi

# What runs: production dependencies, the built client, the server and the sprites. The app files belong to root, so the
# `node` user can read them and cannot change them. The only place it writes is /data (a volume).
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY sprites ./sprites
COPY tsconfig.json ./
# Outside /app, so the list of files in /app stays as it is. Empty unless the image was built with WITH_QUAKE=1.
COPY --from=quake /quake /quake
RUN mkdir /data && chown node:node /data

# LOG_NAMES=0: the log names people by id only. TSX_DISABLE_CACHE=1: the TypeScript loader writes no cache files, so
# the image also runs with a read-only root file system.
ENV DATA_DIR=/data PORT=3001 LOG_NAMES=0 TSX_DISABLE_CACHE=1 QUAKE_DIR=/quake
ARG GIT_SHA=unknown
ENV APP_REVISION=$GIT_SHA

USER node
EXPOSE 3001
# No HEALTHCHECK: the platform probes /health and /ready.
CMD ["node", "--import", "tsx", "server/index.ts"]
