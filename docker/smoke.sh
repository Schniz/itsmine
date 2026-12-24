#!/bin/sh
# Smoke test for one itsmine image. It needs no WhatsApp login: the server keeps serving without a
# session, so the MCP endpoint answers without one.
#
# Usage: docker/smoke.sh IMAGE PLATFORM
#   IMAGE     a local image reference, such as itsmine:smoke
#   PLATFORM  the os/arch the image must have, such as linux/arm64. Any other fails the test.
#
# Checks, in order: the architecture, that `itsmine schema` prints the committed schema, and that
# `tools/list` on the MCP endpoint names the expected tools. Run from the repository root.
set -eu

image=$1
platform=$2
schema=${SCHEMA:-itsmine.schema.json}
port=${SMOKE_PORT:-18765}
name=itsmine-smoke-$$
tmp=$(mktemp)

log() { printf 'smoke: %s\n' "$*" >&2; }
die() { log "error: $*"; exit 1; }
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  rm -f "$tmp"
}
trap cleanup EXIT

actual=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")
[ "$actual" = "$platform" ] || die "$image is $actual, not $platform"
log "$image is $platform"

docker run --rm "$image" schema > "$tmp" || die "'itsmine schema' failed"
cmp -s "$tmp" "$schema" || die "'itsmine schema' differs from $schema"
log "schema matches $schema"

docker run -d --name "$name" -p "127.0.0.1:$port:8765" "$image" >/dev/null
attempt=0
until body=$(curl -fsS --max-time 5 "http://127.0.0.1:$port/mcp" \
    -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' 2>/dev/null); do
  if [ "$(docker inspect --format '{{.State.Running}}' "$name")" != true ]; then
    docker logs "$name" >&2 || true
    die "the container stopped before it answered"
  fi
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    docker logs "$name" >&2 || true
    die "no MCP answer on port $port after 60 s"
  fi
  sleep 1
done

printf '%s' "$body" | jq -e '
  .jsonrpc == "2.0" and .id == 1
  and ([.result.tools[].name] | contains(["list_sources", "list_chats", "list_contacts", "search_messages"]))
' >/dev/null || { printf '%s\n' "$body" >&2; die "tools/list does not name the expected tools"; }
log "tools/list names the expected tools"
