# Disposable repo-review agent image.
# Nothing secret is baked in: model provider config is mounted at runtime.
FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends bash git ripgrep ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Pin the reviewer's own supply chain (defender tooling is inside the trust
# boundary). Bump deliberately and rebuild on a schedule.
RUN npm install -g @earendil-works/pi-coding-agent@1.10.0

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]

# node:22-slim ships a non-root "node" user (uid 1000).
USER node
