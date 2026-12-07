FROM --platform=$BUILDPLATFORM golang:1.27.3-alpine AS build

ARG TARGETARCH

WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY server/cmd ./cmd
COPY server/internal ./internal
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -trimpath -ldflags='-s -w' -o /out/istudio-server ./cmd/server

FROM alpine:3.22
LABEL org.opencontainers.image.licenses="MIT"
RUN apk add --no-cache ca-certificates wget
COPY --from=build /out/istudio-server /usr/local/bin/istudio-server
COPY LICENSE /opt/istudio/licenses/istudio-LICENSE
ENV API_HOST=0.0.0.0 API_PORT=4000 STORAGE_ROOT=/data/uploads
EXPOSE 4000
VOLUME ["/data/uploads"]
ENTRYPOINT ["/usr/local/bin/istudio-server"]
