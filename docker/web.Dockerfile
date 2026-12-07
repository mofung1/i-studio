FROM node:22-bookworm-slim AS build

WORKDIR /app
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY web ./
ARG NEXT_PUBLIC_API_BASE_URL=
ARG ADMIN_INTERNAL_BASE_URL=http://admin:8080
ARG API_INTERNAL_BASE_URL=http://api:4000
ARG NEXT_PUBLIC_SITE_URL=
ARG SITE_ENV=development
ARG NEXT_IMAGE_UNOPTIMIZED=0
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL \
    ADMIN_INTERNAL_BASE_URL=$ADMIN_INTERNAL_BASE_URL API_INTERNAL_BASE_URL=$API_INTERNAL_BASE_URL \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL SITE_ENV=$SITE_ENV NEXT_STANDALONE=1 \
    NEXT_IMAGE_UNOPTIMIZED=$NEXT_IMAGE_UNOPTIMIZED
RUN pnpm build

FROM node:22-bookworm-slim
LABEL org.opencontainers.image.licenses="MIT"
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY LICENSE /opt/istudio/licenses/istudio-LICENSE
EXPOSE 3000
CMD ["node", "server.js"]
