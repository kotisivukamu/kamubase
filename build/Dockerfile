# The publish builder: one throwaway machine per publish of a customer
# backend repo runs build.sh (see there) and exits. Published as the
# `builder-<sha12>` image by .github/workflows/images.yml; a hosting platform
# pins one by tag. Same Node base as runtime.Dockerfile, so whatever a
# dependency compiles here runs there.
FROM node:26-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@11.3.0 \
 && pnpm config set --location=global store-dir /var/cache/kamu-pnpm-store \
 && pnpm config set --location=global verify-deps-before-run false
# The store sits outside /app, so it never lands in the image layer; no
# install prompts (CI).
ENV CI=true
COPY build.sh platform-rule.mjs kamu-packages.mjs bump.mjs /kamu-build/
RUN chmod +x /kamu-build/build.sh
ENTRYPOINT ["/kamu-build/build.sh"]
