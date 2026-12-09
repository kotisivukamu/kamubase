# syntax=docker/dockerfile:1.7
# The base of every image published from a customer repo: the platform's
# publish adds exactly one layer on top, /app as build.sh left it (sources,
# migrations, public, production node_modules), and keeps this config.
# Published as the `runtime-<sha12>` image by .github/workflows/images.yml; a
# hosting platform pins one by tag. Matches the root Dockerfile's final stage.
#
# Litestream, for the backup add-on (AGENTS.md, "Continuous backup"), pinned
# by version and by the checksums of its release's checksums.txt. The root
# Dockerfile pins the same (test/backup.test.ts checks), and CI's tests run
# this version.
FROM node:26-slim AS litestream
ARG TARGETARCH
ARG LITESTREAM_VERSION=0.5.19
ARG LITESTREAM_SHA256_AMD64=35d6df14ea5462e442a56f819318a6fd305ae7d9f8a5d9b71b27662124c2ec87
ARG LITESTREAM_SHA256_ARM64=031b0929c903a52b3a90177f16c168b837bd01978027237806fdca88bbd970f9
ADD --checksum=sha256:${LITESTREAM_SHA256_AMD64} https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-${LITESTREAM_VERSION}-linux-x86_64.tar.gz /tmp/litestream-amd64.tar.gz
ADD --checksum=sha256:${LITESTREAM_SHA256_ARM64} https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-${LITESTREAM_VERSION}-linux-arm64.tar.gz /tmp/litestream-arm64.tar.gz
RUN tar -xzf "/tmp/litestream-${TARGETARCH}.tar.gz" -C /usr/local/bin litestream

FROM node:26-slim
ENV NODE_ENV=production \
    KAMUBASE_DATA_DIR=/data \
    PORT=8080
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY kamubase-start kamubase-prestart.mjs /kamu-runtime/
WORKDIR /app
EXPOSE 8080
# Without the add-on the entrypoint just runs the command (exec), as before.
ENTRYPOINT ["/kamu-runtime/kamubase-start"]
CMD ["node", "src/server.ts"]
