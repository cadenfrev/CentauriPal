# Ubuntu 24.04 because that is what the OrcaSlicer Linux build targets.
# Node comes from the official image.
FROM node:22-trixie-slim AS node

FROM ubuntu:24.04
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm

# In-app slicing bundles OrcaSlicer (x86-64 computers only). To leave it out
# and save about 700 MB:  docker compose build --build-arg WITH_SLICER=0
ARG WITH_SLICER=1
ARG ORCA_VERSION=2.3.1
RUN set -e; \
  apt-get update; \
  apt-get install -y --no-install-recommends ca-certificates; \
  if [ "$WITH_SLICER" = "1" ] && [ "$(dpkg --print-architecture)" = "amd64" ]; then \
    apt-get install -y --no-install-recommends curl libegl1 libgl1 libwebkit2gtk-4.1-0; \
    cd /opt; \
    curl -fsSL -o orca.AppImage "https://github.com/SoftFever/OrcaSlicer/releases/download/v${ORCA_VERSION}/OrcaSlicer_Linux_AppImage_Ubuntu2404_V${ORCA_VERSION}.AppImage"; \
    chmod +x orca.AppImage; ./orca.AppImage --appimage-extract > /dev/null; rm orca.AppImage; \
    mv squashfs-root orca; \
    if /opt/orca/bin/orca-slicer --help > /dev/null 2>&1; then echo "OrcaSlicer ready"; \
    else echo "WARNING: OrcaSlicer would not start here; slicing stays off"; rm -rf /opt/orca; fi; \
    apt-get purge -y curl; apt-get autoremove -y; \
  fi; \
  rm -rf /var/lib/apt/lists/*

WORKDIR /bridge
COPY package*.json ./
# ONNX Runtime (for the camera check) ships builds for every system; keep
# only the CPU build for this one and skip its GPU download.
ENV ONNXRUNTIME_NODE_INSTALL=skip
RUN npm ci --omit=dev \
  && ORT=node_modules/onnxruntime-node/bin/napi-v6 \
  && ARCH=$(node -p "process.arch") \
  && if [ -d "$ORT" ]; then rm -rf $ORT/darwin $ORT/win32; \
       for a in $ORT/linux/*; do [ "$(basename $a)" = "$ARCH" ] || rm -rf "$a"; done; \
       rm -f $ORT/linux/$ARCH/libonnxruntime_providers_cuda.so $ORT/linux/$ARCH/libonnxruntime_providers_tensorrt.so; fi \
  && npm cache clean --force
COPY src ./src
COPY public ./public
COPY app-web ./app-web
ENV DATA_DIR=/data PORT=8787 ORCA_SLICER=/opt/orca/bin/orca-slicer
VOLUME /data
EXPOSE 8787
CMD ["node", "src/server.js"]
