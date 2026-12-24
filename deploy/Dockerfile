# The image for Fly.io.
#
# Stage "client": the browser client for protocol 709 (client/build.sh).
# The build needs the data report of the official server, thus this stage
# downloads the server file from Mojang. The server file stays in this
# stage. The client contains tables that come from the data report.
#
# Stage "proxy": the game proxy (proxy/infinite_proxy.ex) as one executable,
# made with beam.com.
#
# The stages "client-files" and "proxy-files" have only the result of the
# two stages. A play session on a GitHub runner uses them without the image:
#   docker build -f deploy/Dockerfile --target client-files --output run/parts/client .
#
# The last stage contains no file of Mojang: deploy/start.sh downloads them
# to the volume at the first start.

FROM node:22-bookworm-slim AS client
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-17-jre-headless git curl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@10.32.1
WORKDIR /src
COPY client client
RUN set -e; \
    curl -fsSL -o version.json https://piston-meta.mojang.com/v1/packages/c72805a04a8e08cd5d773230293dc88ccf2e5f4e/20w14infinite.json; \
    curl -fsSL -o server.jar "$(node -p "require('./version.json').downloads.server.url")"; \
    echo "$(node -p "require('./version.json').downloads.server.sha1")  server.jar" | sha1sum -c -; \
    java -Xmx1G -cp server.jar net.minecraft.data.Main --reports --output /gen > /dev/null; \
    rm -f server.jar version.json
RUN bash client/build.sh /gen/reports /client-out /work && rm -rf /work /gen

FROM node:22-bookworm-slim AS proxy
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /proxy
# beam.com v0.1.0-rc.8 (https://github.com/sntran/BEAM.com), with its SHA-256.
RUN curl -fsSL -o beam.com https://github.com/sntran/BEAM.com/releases/download/v0.1.0-rc.8/beam.com \
 && echo "6f0898976b4c51b0e7d4079bc421072c82e3c8c6d0334eb7becc17a1787dbc72  beam.com" | sha256sum -c - \
 && chmod +x beam.com
COPY proxy/infinite_proxy.ex .
RUN sh ./beam.com infinite_proxy.ex -o /infinite-proxy.com

FROM scratch AS client-files
COPY --from=client /client-out /

FROM scratch AS proxy-files
COPY --from=proxy /infinite-proxy.com /

FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-17-jdk-headless curl unzip zip ca-certificates procps \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY probe probe
COPY layer layer
COPY deploy deploy
COPY --from=client /client-out /app/client
COPY --from=proxy /infinite-proxy.com /app/infinite-proxy.com

# The direct client (protocol 709) with the game proxy, and no ViaProxy.
# The settings are for a machine with 2 GB of memory (FINDINGS.md, "Seventh
# test" and "Eighth test").
ENV DATA_DIR=/data \
    PORT=8080 \
    HOST=0.0.0.0 \
    CLIENT_DIR=/app/client \
    GAME_PROXY_BIN=/app/infinite-proxy.com \
    VIAPROXY=0 \
    VIEW_DISTANCE=4 \
    PLAYER_IDLE_TIMEOUT=15 \
    MAX_PLAYERS=2 \
    MOTD="Infinite dimensions" \
    SERVER_START_SECONDS=600 \
    SERVER_JAVA_OPTS="-Xms256M -Xmx1G -XX:+UseSerialGC -XX:ReservedCodeCacheSize=64m -Xss512k -XX:MaxDirectMemorySize=64m" \
    VIA_JAVA_OPTS="-Xmx320M -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:ReservedCodeCacheSize=32m -Xss512k -XX:MaxDirectMemorySize=64m" \
    DIMDUMP_JAVA_OPTS="-Xmx256M -XX:+UseSerialGC -XX:TieredStopAtLevel=1"

EXPOSE 8080
CMD ["bash", "/app/deploy/start.sh"]
