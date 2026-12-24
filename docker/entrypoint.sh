#!/bin/sh
# itsmine container entrypoint. POSIX sh, no init system.
#
# Started as root (the default), it makes /config, /data and /state owned by PUID:PGID, seeds the
# config on first start, refreshes the schema, then drops to PUID:PGID and `exec`s itsmine. The
# exec replaces this process, so itsmine is PID 1 and receives SIGTERM directly.
#
# Started as another user (`docker run --user`, or `user:` in compose), it changes no ownership and
# runs itsmine as that user. PUID and PGID are then not used.
set -eu

BIN=/usr/local/bin/itsmine
DEFAULT_CONFIG=/defaults/itsmine.default.toml
CONFIG=/config/itsmine.toml
SCHEMA=/config/itsmine.schema.json
STATE_DIR=/state
OWNER_STAMP=/config/.owner

log() { printf 'entrypoint: %s\n' "$*" >&2; }
die() { log "error: $*"; exit 1; }

# A uid or gid: digits only, 1 to 65535. Root is refused.
valid_id() {
  case $1 in
    ''|*[!0-9]*) return 1 ;;
  esac
  [ "${#1}" -le 5 ] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

# An octal umask: three or four digits, each 0 to 7.
valid_umask() {
  case $1 in
    [0-7][0-7][0-7]|[0-7][0-7][0-7][0-7]) return 0 ;;
    *) return 1 ;;
  esac
}

PUID=${PUID:-911}
PGID=${PGID:-911}
UMASK=${UMASK:-022}

valid_umask "$UMASK" || die "UMASK must be an octal mode such as 022, not '$UMASK'"
umask "$UMASK"

if [ -n "${TZ:-}" ] && [ ! -e "/usr/share/zoneinfo/$TZ" ]; then
  log "warning: TZ '$TZ' is not a zone name in /usr/share/zoneinfo; libc reads it as a POSIX TZ string"
fi

# Runs a command as the target user when we are root; otherwise runs it as is.
as_target() {
  if [ "$(id -u)" = 0 ]; then
    setpriv --reuid="$PUID" --regid="$PGID" --clear-groups -- "$@"
  else
    "$@"
  fi
}

# Makes /config, /data and /state owned by PUID:PGID. The last owner applied is kept in $OWNER_STAMP.
# The trees are walked only when the owner changes, so a normal start costs nothing, however large
# the media library is. A change walks everything once: the new user must be able to write into the
# existing media folders, and a top-level-only chown would leave those with the old owner.
prepare_mounts() {
  mkdir -p -- /config /data "$STATE_DIR"
  want="$PUID:$PGID"
  if [ "$(cat -- "$OWNER_STAMP" 2>/dev/null || true)" != "$want" ]; then
    log "setting the owner of /config, /data and /state to $want (walks the trees once)"
    chown -R -h -- "$want" /config /data "$STATE_DIR" || die "cannot change the owner of the volumes"
    as_target sh -c 'printf "%s\n" "$1" > "$2"' sh "$want" "$OWNER_STAMP" \
      || die "cannot write $OWNER_STAMP"
  fi
}

# The login state holds keys. Its directory and its files stay owner-only, whatever the umask.
# Blood also sets 0600 on the session database and its side files; this is the same rule at the
# directory level, and it catches files written by anything else.
harden_state() {
  if [ "$(stat -c '%a' -- "$STATE_DIR")" != 700 ]; then
    chmod 0700 -- "$STATE_DIR"
  fi
  find "$STATE_DIR" -mindepth 1 -maxdepth 1 -type f ! -perm 0600 -exec chmod 0600 -- {} +
}

# Writes the default config when there is none. Never overwrites an existing file: `set -C` makes
# the redirection fail if the file exists. The file is owner-only, whatever UMASK says: the user
# adds secrets to it, such as a Telegram api_hash.
seed_config() {
  if [ -e "$CONFIG" ]; then
    return 0
  fi
  log "no $CONFIG; writing the default"
  as_target sh -c 'umask 077; set -C; cat -- "$1" > "$2"' sh "$DEFAULT_CONFIG" "$CONFIG" \
    || die "cannot write $CONFIG"
}

# Refreshes the JSON Schema beside the config, from the binary that will run. Written to a temporary
# file first, so a failure never leaves a half-written schema.
refresh_schema() {
  tmp=/config/.itsmine.schema.json.tmp
  as_target sh -c 'set -eu; "$1" schema > "$2"; mv -f -- "$2" "$3"' sh "$BIN" "$tmp" "$SCHEMA" \
    || die "cannot write $SCHEMA"
}

if [ "$(id -u)" != 0 ]; then
  log "running as uid $(id -u); PUID and PGID are not used and no ownership is changed"
  seed_config
  refresh_schema
  exec "$BIN" "$@"
fi

valid_id "$PUID" || die "PUID must be a number from 1 to 65535, not '$PUID'"
valid_id "$PGID" || die "PGID must be a number from 1 to 65535, not '$PGID'"

prepare_mounts
harden_state
seed_config
refresh_schema

# setpriv sets the ids, clears the supplementary groups, empties the inheritable and bounding
# capability sets, then execs itsmine. Nothing runs between the drop and the exec.
exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups \
  --inh-caps=-all --bounding-set=-all -- "$BIN" "$@"
