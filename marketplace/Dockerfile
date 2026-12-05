FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS web-source
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./

FROM web-source AS web-lint
RUN npm run lint && npm run typecheck

FROM web-source AS web-checkstyle
RUN npm run style:check

FROM web-source AS web-build
RUN npm run build

FROM mcr.microsoft.com/playwright:v1.65.2-noble@sha256:d25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5 AS browser-test
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/playwright.config.ts web/vite.config.ts web/tsconfig.json web/index.html web/allurerc.mjs ./
COPY web/src/ ./src/
COPY web/tests/ ./tests/
CMD ["npm", "run", "test:e2e"]

FROM golang:1.27.4-bookworm@sha256:ce59b41415e2524ae99926fe1f37ce48ba8c194dcbd2a56a65436cdcefa2bd34 AS go-base
WORKDIR /src/server

FROM go-base AS go-lint-tool
RUN go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.15.0

FROM go-base AS go-style-tool
RUN go install github.com/daixiang0/gci@v0.13.7

FROM go-base AS server-test
COPY server/ ./

FROM server-test AS server-lint
COPY --from=go-lint-tool /go/bin/golangci-lint /usr/local/bin/golangci-lint
RUN golangci-lint run ./...

FROM server-test AS server-checkstyle
COPY --from=go-style-tool /go/bin/gci /usr/local/bin/gci
RUN unformatted="$(gofmt -l .)" && if [ -n "$unformatted" ]; then \
      printf 'Go files that need gofmt:\n%s\n' "$unformatted" >&2; exit 1; \
    fi
RUN unordered="$(gci list -s standard -s default -s 'prefix(marketplace/)' -s blank .)" && \
    if [ -n "$unordered" ]; then \
      printf 'Go files with unordered imports:\n%s\n' "$unordered" >&2; exit 1; \
    fi

FROM server-test AS server-build
RUN CGO_ENABLED=0 go build -trimpath -o /out/marketplace ./cmd/marketplace

FROM scratch
WORKDIR /app
COPY --from=server-build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=server-build /out/marketplace /app/marketplace
COPY --from=web-build /src/web/dist /app/web
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/app/marketplace"]
