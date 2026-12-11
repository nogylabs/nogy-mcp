# MCP adapter Dockerfile (NG-704)
FROM node:20-alpine AS build
WORKDIR /app

ENV NODE_ENV=development

RUN apk add --no-cache ca-certificates

COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine AS production
WORKDIR /app

ENV NODE_ENV=production
ENV MCP_HOST=0.0.0.0
ENV MCP_PORT=3100
ENV MCP_TRANSPORT=stdio
ENV LOG_LEVEL=info

RUN apk add --no-cache dumb-init curl

COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist

EXPOSE ${MCP_PORT}

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://localhost:${MCP_PORT}/mcp/health" >/dev/null 2>&1 || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/index.js"]

