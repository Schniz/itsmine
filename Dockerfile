# syntax=docker/dockerfile:1.10
#
# itsmine: a multi-stage image for linux/amd64 and linux/arm64, on Ubuntu.
#
#   toolchain  Ubuntu, Clang, lld, and Blood $BLOOD_VERSION. Runs on the build host. Changes rarely.
#   deps       `blood pkg fetch`, from the manifests and lock only. Runs on the build host.
#   build      the release binary, cross-compiled for $TARGETARCH on the build host.
#   rootfs     the data the runtime gets from packages it does not install. Runs on the build host.
#   binary     the bare binary, for export. Not part of the runtime image.
#   runtime    Ubuntu with the binary and an entrypoint. Only COPY runs for the target platform,
#              so no emulator is needed to build an image for another architecture.
#
# The build and the runtime use the same Ubuntu release and the same image digest, so the glibc the
# binary links against is the glibc it runs on. The pins below move together. $BLOOD_INSTALL_SHA256
# is the SHA-256 of tools/install/install.sh at tag v$BLOOD_VERSION. install.sh checks the archive
# against that release's SHA256SUMS.txt.

# ubuntu:26.04, the multi-arch index digest.
ARG UBUNTU_IMAGE=ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd
ARG BLOOD_VERSION=0.0.28
ARG BLOOD_INSTALL_SHA256=29e42b571c5a519500dd65a94a285d20ade25f9a953f78c935f139309b526251

# ---------------------------------------------------------------------------
# toolchain: runs on the build host ($BUILDPLATFORM), whatever the target is.
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${UBUNTU_IMAGE} AS toolchain
ARG BLOOD_VERSION
ARG BLOOD_INSTALL_SHA256
ARG TARGETARCH
ARG BUILDARCH
ENV DEBIAN_FRONTEND=noninteractive

# Clang 16+ (resolute ships 21). lld links every target. binutils and libc6-dev are the build host's
# own. netbase, tzdata and the CA bundle are copied into the runtime, see the rootfs stage.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git clang lld binutils libc6-dev netbase tzdata \
 && rm -rf /var/lib/apt/lists/*

# A different target needs the C library and the GCC start files of that architecture. The cross
# packages are `Architecture: all` and come from the main archive for either host, so this needs no
# multiarch and no ports mirror. Their glibc is the runtime's glibc: same Ubuntu release.
RUN set -eux; \
    case "$TARGETARCH" in \
      amd64) triple=x86_64-linux-gnu; gnu=x86-64; deb=amd64 ;; \
      arm64) triple=aarch64-linux-gnu; gnu=aarch64; deb=arm64 ;; \
      *) echo "unsupported target architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    if [ "$TARGETARCH" != "$BUILDARCH" ]; then \
      apt-get update; \
      apt-get install -y --no-install-recommends "gcc-${gnu}-linux-gnu" "libc6-dev-${deb}-cross"; \
      rm -rf /var/lib/apt/lists/*; \
      test -e "/usr/${triple}/lib/crt1.o"; \
      gcc_dir="$(dirname "$(ls "/usr/lib/gcc-cross/${triple}"/*/crtbeginS.o | head -n 1)")"; \
      printf '%s\n' '#!/bin/sh' \
        '# Links the target with lld, against the cross C library and GCC start files.' \
        "exec clang -fuse-ld=lld -B$gcc_dir -L/usr/$triple/lib \"\$@\"" \
        > /usr/local/bin/blood-cc; \
    else \
      printf '%s\n' '#!/bin/sh' 'exec clang "$@"' > /usr/local/bin/blood-cc; \
    fi; \
    chmod 0755 /usr/local/bin/blood-cc

RUN curl -fsSL -o /tmp/install.sh \
      "https://raw.githubusercontent.com/anomalyco/blood/v${BLOOD_VERSION}/tools/install/install.sh" \
 && echo "${BLOOD_INSTALL_SHA256}  /tmp/install.sh" | sha256sum -c - \
 && sh /tmp/install.sh --version "${BLOOD_VERSION}" --root /opt/blood \
 && rm -f /tmp/install.sh

ENV BLOOD_HOME=/opt/blood \
    PATH=/opt/blood/bin:${PATH} \
    BLOOD_CC=/usr/local/bin/blood-cc
RUN blood --version && clang --version | head -n 1

# ---------------------------------------------------------------------------
# deps: the package layer. Only manifests are copied here, so editing source
# does not refetch packages.
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM toolchain AS deps
ENV BLOOD_PKG_CACHE=/opt/blood-pkgs
WORKDIR /src
COPY workspace.blood package.lock ./
# One line per workspace member manifest. Add a line when you add a member, or this
# layer does not see it. The build stage copies the whole source regardless.
COPY app/package.blood app/
COPY packages/archive/package.blood packages/archive/
COPY packages/bank/package.blood packages/bank/
COPY packages/cdp/package.blood packages/cdp/
COPY packages/connector/package.blood packages/connector/
COPY packages/ledger/package.blood packages/ledger/
COPY packages/ledger_archive/package.blood packages/ledger_archive/
COPY packages/mcp/package.blood packages/mcp/
COPY packages/passkey/package.blood packages/passkey/
COPY packages/qr/package.blood packages/qr/
COPY packages/telegram/package.blood packages/telegram/
COPY packages/tg_crypto/package.blood packages/tg_crypto/
COPY packages/tg_events/package.blood packages/tg_events/
COPY packages/tg_live/package.blood packages/tg_live/
COPY packages/tg_mtproto/package.blood packages/tg_mtproto/
COPY packages/tg_store/package.blood packages/tg_store/
COPY packages/tg_tl/package.blood packages/tg_tl/
COPY packages/token_store/package.blood packages/token_store/
COPY packages/wa_binary/package.blood packages/wa_binary/
COPY packages/wa_events/package.blood packages/wa_events/
COPY packages/wa_inbound/package.blood packages/wa_inbound/
COPY packages/wa_media/package.blood packages/wa_media/
COPY packages/wa_noise/package.blood packages/wa_noise/
COPY packages/wa_proto/package.blood packages/wa_proto/
COPY packages/wa_signal/package.blood packages/wa_signal/
COPY packages/wa_store/package.blood packages/wa_store/
COPY packages/whatsapp/package.blood packages/whatsapp/
COPY packages/web/package.blood packages/web/
RUN blood pkg fetch

# ---------------------------------------------------------------------------
# build: cross-compiles the release binary for $TARGETARCH. Nothing here runs the binary.
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM deps AS build
ARG TARGETARCH
# Portable CPU target: see docs/docker.md, "CPU target". Generic x86-64 is SSE2. The arm64 LSE
# atomic instructions are runtime-detected.
ENV BLOOD_CPU=generic
COPY . .
RUN set -eux; \
    case "$TARGETARCH" in \
      amd64) triple=x86_64-unknown-linux-gnu ;; \
      arm64) triple=aarch64-unknown-linux-gnu ;; \
      *) echo "unsupported target architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    blood build app --target "$triple" -o /out/itsmine

# ---------------------------------------------------------------------------
# rootfs: the files the runtime gets from the packages it does not install. The packages are
# `Architecture: all`, so the build host's copies are the target's. Runs on the build host.
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM toolchain AS rootfs
RUN set -eux; \
    mkdir -p /rootfs/config /rootfs/data /rootfs/state /rootfs/defaults; \
    cp -a --parents \
      /etc/localtime /etc/protocols /etc/services /etc/rpc \
      /etc/ca-certificates.conf /etc/ssl/certs \
      /usr/share/zoneinfo /usr/share/ca-certificates \
      /rootfs/

# ---------------------------------------------------------------------------
# binary: the bare binary, not part of the runtime image. It exports the file for inspection:
#   docker buildx build --target binary --platform linux/arm64 -o type=local,dest=out .
# ---------------------------------------------------------------------------
FROM scratch AS binary
COPY --from=build /out/itsmine /itsmine

# ---------------------------------------------------------------------------
# runtime: the only stage for the target platform. COPY only, no RUN.
# ---------------------------------------------------------------------------
FROM ${UBUNTU_IMAGE} AS runtime
COPY --from=rootfs /rootfs/ /

COPY --from=build --chmod=0555 /out/itsmine /usr/local/bin/itsmine
COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/entrypoint
COPY docker/itsmine.default.toml /defaults/itsmine.default.toml

# Like linuxserver.io images: the entrypoint maps the volumes to PUID:PGID and applies UMASK.
# The container starts as root so that it can do that. See docs/docker.md, "Behaviour".
ENV PUID=911 \
    PGID=911 \
    UMASK=022
VOLUME ["/config", "/data", "/state"]
EXPOSE 8765
ENTRYPOINT ["/usr/local/bin/entrypoint"]
CMD ["--config", "/config/itsmine.toml"]
