# syntax=docker/dockerfile:1.10
#
# itsmine: a multi-stage image for linux/amd64 and linux/arm64.
#
#   toolchain  Debian, Clang, and Blood $BLOOD_VERSION. Changes rarely.
#   deps       `blood pkg fetch`, from the manifests and lock only. Changes with dependencies.
#   build      the release binary, from the full source.
#   data       an empty /data owned by the runtime user.
#   runtime    distroless cc: glibc, CA certificates, and the binary. No shell.
#
# The pins below move together. $BLOOD_INSTALL_SHA256 is the SHA-256 of
# tools/install/install.sh at tag v$BLOOD_VERSION. install.sh checks the archive against
# that release's SHA256SUMS.txt. Both base images are trixie, so the builder's glibc
# is the runtime's glibc.

ARG DEBIAN_IMAGE=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
ARG RUNTIME_IMAGE=gcr.io/distroless/cc-debian13@sha256:d3060f1f46d2e4b2e11b5dfc1244df4402ec9f3e3cc2ecca5eae6bd1ee76890a
ARG BLOOD_VERSION=0.0.20
ARG BLOOD_INSTALL_SHA256=2e2c0e901fda87443130bc45e69678974c581a466e645b441b3dc0d0dfe44ab8

# ---------------------------------------------------------------------------
# toolchain
# ---------------------------------------------------------------------------
FROM ${DEBIAN_IMAGE} AS toolchain
ARG BLOOD_VERSION
ARG BLOOD_INSTALL_SHA256
ENV DEBIAN_FRONTEND=noninteractive

# Clang 16+ (trixie ships 19). binutils and libc6-dev are the linker and the C runtime.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git clang binutils libc6-dev \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL -o /tmp/install.sh \
      "https://raw.githubusercontent.com/anomalyco/blood/v${BLOOD_VERSION}/tools/install/install.sh" \
 && echo "${BLOOD_INSTALL_SHA256}  /tmp/install.sh" | sha256sum -c - \
 && sh /tmp/install.sh --version "${BLOOD_VERSION}" --root /opt/blood \
 && rm -f /tmp/install.sh

ENV BLOOD_HOME=/opt/blood \
    PATH=/opt/blood/bin:${PATH} \
    BLOOD_CC=clang
RUN blood --version && clang --version | head -n 1

# ---------------------------------------------------------------------------
# deps: the package layer. Only manifests are copied here, so editing source
# does not refetch packages.
# ---------------------------------------------------------------------------
FROM toolchain AS deps
ENV BLOOD_PKG_CACHE=/opt/blood-pkgs
WORKDIR /src
COPY workspace.blood package.lock ./
# One line per workspace member manifest. Add a line when you add a member, or this
# layer does not see it. The build stage copies the whole source regardless.
COPY app/package.blood app/
COPY packages/archive/package.blood packages/archive/
COPY packages/connector/package.blood packages/connector/
COPY packages/mcp/package.blood packages/mcp/
COPY packages/qr/package.blood packages/qr/
COPY packages/wa_binary/package.blood packages/wa_binary/
COPY packages/wa_events/package.blood packages/wa_events/
COPY packages/wa_inbound/package.blood packages/wa_inbound/
COPY packages/wa_media/package.blood packages/wa_media/
COPY packages/wa_noise/package.blood packages/wa_noise/
COPY packages/wa_proto/package.blood packages/wa_proto/
COPY packages/wa_signal/package.blood packages/wa_signal/
COPY packages/wa_store/package.blood packages/wa_store/
COPY packages/whatsapp/package.blood packages/whatsapp/
RUN blood pkg fetch

# ---------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------
FROM deps AS build
# Portable CPU target: see README, "Docker". Generic x86-64 (SSE2) and generic
# arm64 (armv8-a) run on every CPU of that architecture.
ENV BLOOD_CPU=generic
COPY . .
RUN blood build app -o /out/itsmine \
 && /out/itsmine --help

# ---------------------------------------------------------------------------
# data: an empty /data owned by the runtime user. The runtime image has no shell,
# so it cannot make this directory itself.
# ---------------------------------------------------------------------------
FROM ${DEBIAN_IMAGE} AS data
RUN install -d -o 10001 -g 10001 -m 0700 /data

# ---------------------------------------------------------------------------
# runtime: glibc, CA certificates, /etc/nsswitch.conf and the binary. No shell,
# no package manager. Same glibc release (trixie) as the builder, so the binary
# finds the libc it was linked against.
# ---------------------------------------------------------------------------
FROM ${RUNTIME_IMAGE} AS runtime
COPY --from=data --chown=10001:10001 /data /data
COPY --from=build --chmod=0555 /out/itsmine /usr/local/bin/itsmine

# Config and data live in /data. Mount a config at /data/itsmine.toml (see
# docker/itsmine.docker.toml). The token comes from the environment, never from the image.
WORKDIR /data
USER 10001:10001
VOLUME ["/data"]
EXPOSE 8765
ENTRYPOINT ["/usr/local/bin/itsmine"]
CMD ["--config", "/data/itsmine.toml"]
