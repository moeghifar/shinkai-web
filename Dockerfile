# Base images are pinned by digest, the same as the engine.
FROM cgr.dev/chainguard/go:latest@sha256:0cc478fe9b86b029d34d2511bd50a3c096a1b6dc78d818b7448bb9bb9c1788cb AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY . .
RUN chmod 755 config && CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags="-s -w" -o /shinkai-web .

# No shell, no package manager, only the program.
FROM cgr.dev/chainguard/static:latest@sha256:9616212efb30553fb3426d2ce6dc82ff0c0199b209052683a76401331b654b80
COPY --from=builder /shinkai-web /shinkai-web
# The config the console may change. The folder must be writable: a save writes a new file and renames it.
COPY --from=builder --chown=65532:65532 /src/config/default.json /config/shinkai.json
USER 65532:65532
ENV ADDR=:8080 SHINKAI_CONFIG=/config/shinkai.json
EXPOSE 8080
ENTRYPOINT ["/shinkai-web"]
CMD ["showcase"]
