# syntax=docker/dockerfile:1.7
# Builds the empty app (templates/base, package kamubase-template) into an
# image: docker build . An app with a blueprint is run from a customer repo
# made by scripts/repo-template/generate.ts (see "Running an instance by
# hand" in AGENTS.md). The deploy copies the template's files plus its
# production dependencies.
FROM node:26-slim AS build
ARG APP=kamubase-template
RUN npm install -g pnpm@11.3.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm build \
 && pnpm --filter "$APP" deploy --prod --legacy /app

# The same Litestream as build/runtime.Dockerfile (test/backup.test.ts checks).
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
COPY build/kamubase-start build/kamubase-prestart.mjs /kamu-runtime/
WORKDIR /app
COPY --from=build /app .
EXPOSE 8080
ENTRYPOINT ["/kamu-runtime/kamubase-start"]
CMD ["node", "src/server.ts"]
