# LifeTrack MCP server. Build from the REPOSITORY ROOT:
#   docker build -f apps/mcp-server/Dockerfile -t lifetrack-mcp .
#   docker run --env-file /path/to/mcp.env -p 127.0.0.1:8787:8787 lifetrack-mcp
# The container speaks plain http: put an https proxy (or a platform that provides https) in front of it. Run ONE instance.
# Only the files named below are copied, so no .env file from the repository can end up in the image.

FROM node:22-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@10.28.0

# Manifests first, so dependencies are cached until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
# The lockfile names the patches of the phone app; pnpm wants the files to be there.
COPY patches patches
COPY apps/mcp-server/package.json apps/mcp-server/tsconfig.json apps/mcp-server/
COPY packages/constants/package.json packages/constants/
COPY packages/core/package.json packages/core/
COPY packages/data/package.json packages/data/
COPY packages/schemas/package.json packages/schemas/
COPY packages/types/package.json packages/types/
COPY packages/utils/package.json packages/utils/
RUN pnpm install --frozen-lockfile --filter "@lifetrack/mcp-server..."

COPY packages/constants/src packages/constants/src
COPY packages/core/src packages/core/src
COPY packages/data/src packages/data/src
COPY packages/schemas/src packages/schemas/src
COPY packages/utils/src packages/utils/src
COPY apps/mcp-server/scripts apps/mcp-server/scripts
COPY apps/mcp-server/src apps/mcp-server/src
RUN pnpm --filter @lifetrack/mcp-server build

# The build is one self-contained file: the final image needs no node_modules.
FROM node:22-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
WORKDIR /app
COPY --from=build /repo/apps/mcp-server/dist/server.mjs ./server.mjs
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.mjs"]
