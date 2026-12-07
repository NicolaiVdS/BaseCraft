# The PDF sidecar: a headless Chromium the BaseCraft server drives over the DevTools protocol (--chromiumUrl ws://chromium:9222).
# It holds no secret and needs no network of its own: compose.yaml puts it on an internal network only the server can reach.
# The DevTools port has no authentication: never publish it.
FROM debian:13-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-dejavu-core socat ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 10001 --create-home --shell /usr/sbin/nologin chrome
USER chrome
# compose.yaml mounts the root read-only: what Chromium writes in its home (its crash reporter ends it when it cannot) goes to the tmpfs.
ENV HOME=/tmp
EXPOSE 9222
# Chromium only listens on 127.0.0.1 in recent versions (--remote-debugging-address is ignored): socat hands the container's own address to it.
# --no-sandbox: the kernel sandbox needs capabilities this container does not have (cap_drop ALL); the container IS the sandbox.
ENTRYPOINT ["/bin/sh", "-c", "socat TCP-LISTEN:9222,fork,reuseaddr,max-children=64 TCP:127.0.0.1:9223 & exec chromium --headless --no-sandbox --disable-gpu --disable-dev-shm-usage --no-first-run --disable-extensions --user-data-dir=/tmp/profile --remote-debugging-address=127.0.0.1 --remote-debugging-port=9223 about:blank"]
