#!/bin/bash
# Install/upgrade wechat-callback bind API on this host.
# Compatible with bash on CentOS 7 and Python 3.6. Does not restart Hydro.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: install-wechat-bind.sh [--dry-run] [--backup-only] [--service] [--nginx] [--all] [--rollback DIR]
  --dry-run       print actions, change nothing
  --backup-only   take a timestamped backup and exit
  --service       install binary, env, data dir; restart wechat-callback only; selftest
  --nginx         add HTTPS /internal/bind/ location and reload OpenResty
  --all           backup + service + nginx (default if no action flag)
  --rollback DIR  restore backup DIR and reload/restart callback only
EOF
}

DRY=0
DO_BACKUP=0
DO_SERVICE=0
DO_NGINX=0
ROLLBACK_DIR=""
ACTION_SET=0

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --backup-only) DO_BACKUP=1; ACTION_SET=1 ;;
    --service) DO_SERVICE=1; ACTION_SET=1 ;;
    --nginx) DO_NGINX=1; ACTION_SET=1 ;;
    --all) DO_BACKUP=1; DO_SERVICE=1; DO_NGINX=1; ACTION_SET=1 ;;
    --rollback) ROLLBACK_DIR="${2:-}"; shift; ACTION_SET=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown arg: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

if [ "$ACTION_SET" -eq 0 ]; then
  DO_BACKUP=1
  DO_SERVICE=1
  DO_NGINX=1
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "must run as root" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN_SRC="${BIN_SRC:-$SCRIPT_DIR/wechat-callback}"
BACKUP_ROOT="/root/wechat-callback-backups"
BIN_DST="/opt/wechat-callback/wechat-callback"
ENV_FILE="/etc/wechat-callback/wechat-callback.env"
UNIT_FILE="/etc/systemd/system/wechat-callback.service"
NGINX_BIN="/usr/local/openresty/nginx/sbin/nginx"
NGINX_CONF="/usr/local/openresty/nginx/conf/conf.d/mahao.anosm.com.conf"
DATA_DIR="/var/lib/wechat-callback"
HYDRO_ENV="/opt/oj/backend/wechat-bind.env"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="${BACKUP_ROOT}/${STAMP}-pre-bind-api"

run() {
  if [ "$DRY" -eq 1 ]; then
    printf 'DRY:'
    printf ' %q' "$@"
    printf '\n'
    return 0
  fi
  "$@"
}

sha_of() {
  sha256sum "$1" | awk '{print $1}'
}

backup_now() {
  local dest="$1"
  echo "backup -> $dest"
  if [ "$DRY" -eq 1 ]; then
    echo "DRY: would backup binary/unit/env/nginx/data into $dest"
    return 0
  fi
  mkdir -p "$dest/files$(dirname "$BIN_DST")"
  mkdir -p "$dest/files$(dirname "$ENV_FILE")"
  mkdir -p "$dest/files$(dirname "$UNIT_FILE")"
  mkdir -p "$dest/files$(dirname "$NGINX_CONF")"
  mkdir -p "$dest/files${DATA_DIR}"
  cp -a "$BIN_DST" "$dest/files$BIN_DST"
  cp -a "$ENV_FILE" "$dest/files$ENV_FILE"
  if [ -f "${ENV_FILE}.bak.preconfig" ]; then
    cp -a "${ENV_FILE}.bak.preconfig" "$dest/files${ENV_FILE}.bak.preconfig"
  fi
  cp -a "$UNIT_FILE" "$dest/files$UNIT_FILE"
  cp -a "$NGINX_CONF" "$dest/files$NGINX_CONF"
  if [ -d "$DATA_DIR" ]; then
    cp -a "$DATA_DIR" "$dest/files$(dirname "$DATA_DIR")/"
  fi
  if [ -f "$HYDRO_ENV" ]; then
    mkdir -p "$dest/files$(dirname "$HYDRO_ENV")"
    cp -a "$HYDRO_ENV" "$dest/files$HYDRO_ENV"
  fi
  {
    echo "backup_dir=$dest"
    echo "created_at=$(date '+%Y-%m-%d %H:%M:%S %Z')"
    echo "hostname=$(hostname)"
    echo "BIN $BIN_DST SHA256=$(sha_of "$BIN_DST")"
    echo "ENV $ENV_FILE (contents not copied to this manifest)"
    echo "UNIT $UNIT_FILE SHA256=$(sha_of "$UNIT_FILE")"
    echo "NGINX $NGINX_CONF SHA256=$(sha_of "$NGINX_CONF")"
  } > "$dest/MANIFEST.txt"
  chmod 600 "$dest/MANIFEST.txt"
  install -m 700 "$SCRIPT_DIR/install-wechat-bind.sh" "$BACKUP_ROOT/install-wechat-bind.sh"
  cat > "$dest/ROLLBACK.sh" <<EOF
#!/bin/bash
set -euo pipefail
exec /bin/bash "$BACKUP_ROOT/install-wechat-bind.sh" --rollback "$dest"
EOF
  chmod 700 "$dest/ROLLBACK.sh"
  cat > "$dest/ROLLBACK.txt" <<EOF
Rollback for wechat-callback bind-api backup $dest
This restores the callback binary, env, unit, OpenResty vhost, and bind data dir.
It restarts wechat-callback only and reloads OpenResty. It does not touch Hydro.

  bash $dest/ROLLBACK.sh
  # or:
  bash $BACKUP_ROOT/install-wechat-bind.sh --rollback $dest
EOF
  chmod 600 "$dest/ROLLBACK.txt"
  echo "backup done $dest"
}

ensure_bridge_token() {
  # Add WECHAT_BIND_BRIDGE_TOKEN if missing; never print it.
  if [ "$DRY" -eq 1 ]; then
    echo "DRY: would ensure WECHAT_BIND_BRIDGE_TOKEN in $ENV_FILE and $HYDRO_ENV"
    return 0
  fi
  python3 - "$ENV_FILE" "$HYDRO_ENV" <<'PY'
from __future__ import print_function
import os, sys, re, stat
env_path, hydro_path = sys.argv[1], sys.argv[2]

def parse(path):
    data = {}
    if not os.path.exists(path):
        return data, ""
    text = open(path, "r").read()
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        data[k.strip()] = v.strip().strip('"').strip("'")
    return data, text

env, text = parse(env_path)
token = env.get("WECHAT_BIND_BRIDGE_TOKEN", "")
if len(token) < 32:
    token = os.urandom(16).hex()  # 32 hex chars
    if text and not text.endswith("\n"):
        text += "\n"
    # drop any short existing assignment
    lines = []
    if text:
        for line in text.splitlines():
            if line.strip().startswith("WECHAT_BIND_BRIDGE_TOKEN="):
                continue
            lines.append(line)
        text = "\n".join(lines) + "\n"
    text += "WECHAT_BIND_BRIDGE_TOKEN=%s\n" % token
    os.makedirs(os.path.dirname(env_path), exist_ok=True) if hasattr(os, "makedirs") else None
    # Python 3.6 makedirs exist_ok is supported
    tmp = env_path + ".tmp"
    open(tmp, "w").write(text)
    os.chmod(tmp, 0o600)
    os.rename(tmp, env_path)
    os.chmod(env_path, 0o600)
    print("bridge_token=generated len=%d" % len(token))
else:
    print("bridge_token=existing len=%d" % len(token))

hydro = "WECHAT_BIND_BRIDGE_TOKEN=%s\nWECHAT_BIND_CONNECT_HOST=172.17.0.1\nWECHAT_BIND_TLS_SERVERNAME=mahao.anosm.com\n" % token
os.makedirs(os.path.dirname(hydro_path), exist_ok=True)
tmp = hydro_path + ".tmp"
open(tmp, "w").write(hydro)
os.chmod(tmp, 0o600)
os.rename(tmp, hydro_path)
os.chmod(hydro_path, 0o600)
try:
    os.chown(hydro_path, 0, 0)
    os.chown(env_path, 0, 0)
except Exception:
    pass
PY
}

install_service() {
  if [ ! -x "$BIN_SRC" ] && [ "$DRY" -eq 0 ]; then
    echo "missing binary $BIN_SRC" >&2
    exit 1
  fi
  echo "install service binary from $BIN_SRC"
  run mkdir -p /opt/wechat-callback "$DATA_DIR"
  run systemctl stop wechat-callback.service || true
  run install -o root -g root -m 755 "$BIN_SRC" "$BIN_DST"
  run chown wechatcb:wechatcb "$DATA_DIR"
  run chmod 700 "$DATA_DIR"
  ensure_bridge_token
  # Make sure store path is in env (optional, default is fine)
  if [ "$DRY" -eq 0 ]; then
    if ! grep -q '^WECHAT_BIND_STORE=' "$ENV_FILE"; then
      printf 'WECHAT_BIND_STORE=%s/bind.json\n' "$DATA_DIR" >> "$ENV_FILE"
      chmod 600 "$ENV_FILE"
    fi
  else
    echo "DRY: would add WECHAT_BIND_STORE if missing"
  fi
  run systemctl daemon-reload
  run systemctl start wechat-callback.service
  if [ "$DRY" -eq 1 ]; then
    echo "DRY: would wait for health and run selftest"
    return 0
  fi
  local i ok=0
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    if systemctl is-active --quiet wechat-callback.service; then
      if curl -fsS -m 2 http://127.0.0.1:19080/health 2>/dev/null | grep -q 'configured'; then
        ok=1
        break
      fi
    fi
    sleep 0.25
  done
  if [ "$ok" -ne 1 ]; then
    echo "wechat-callback health check failed" >&2
    systemctl status wechat-callback.service --no-pager -l | tail -40 >&2
    return 1
  fi
  echo "running selftest"
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  if ! "$BIN_DST" -selftest; then
    echo "selftest failed" >&2
    return 1
  fi
  echo "service install ok"
}

insert_nginx_bind() {
  local helper="$SCRIPT_DIR/insert_nginx_bind.py"
  if [ ! -f "$helper" ]; then
    echo "missing $helper" >&2
    return 1
  fi
  if [ "$DRY" -eq 1 ]; then
    echo "DRY: would run python3 $helper $NGINX_CONF"
    return 0
  fi
  python3 "$helper" "$NGINX_CONF"
}
install_nginx() {
  echo "install nginx /internal/bind/ location"
  insert_nginx_bind
  if [ "$DRY" -eq 1 ]; then
    echo "DRY: would $NGINX_BIN -t && $NGINX_BIN -s reload"
    return 0
  fi
  "$NGINX_BIN" -t
  "$NGINX_BIN" -s reload
  echo "nginx reload ok"
}

rollback() {
  local dest="$1"
  if [ ! -d "$dest/files" ]; then
    echo "not a backup dir: $dest" >&2
    exit 1
  fi
  echo "rollback from $dest"
  if [ "$DRY" -eq 1 ]; then
    echo "DRY: would restore files from $dest and restart callback + reload nginx"
    return 0
  fi
  systemctl stop wechat-callback.service || true
  sleep 0.2
  cp -a "$dest/files$BIN_DST" "$BIN_DST"
  chmod 755 "$BIN_DST"
  cp -a "$dest/files$ENV_FILE" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  cp -a "$dest/files$UNIT_FILE" "$UNIT_FILE"
  cp -a "$dest/files$NGINX_CONF" "$NGINX_CONF"
  if [ -d "$dest/files$DATA_DIR" ]; then
    mkdir -p "$DATA_DIR"
    rm -rf "$DATA_DIR"
    cp -a "$dest/files$DATA_DIR" "$DATA_DIR"
    chown -R wechatcb:wechatcb "$DATA_DIR"
    chmod 700 "$DATA_DIR"
  fi
  if [ -f "$dest/files$HYDRO_ENV" ]; then
    cp -a "$dest/files$HYDRO_ENV" "$HYDRO_ENV"
    chmod 600 "$HYDRO_ENV"
  elif [ -f "$HYDRO_ENV" ]; then
    rm -f "$HYDRO_ENV"
  fi
  systemctl daemon-reload
  "$NGINX_BIN" -t
  "$NGINX_BIN" -s reload
  systemctl restart wechat-callback.service
  systemctl is-active --quiet wechat-callback.service
  echo "rollback done"
}

# If service install or nginx fails after a backup in this same run, roll back.
FAIL_ROLLBACK=""
on_err() {
  local rc=$?
  if [ "$rc" -ne 0 ] && [ -n "$FAIL_ROLLBACK" ] && [ "$DRY" -eq 0 ]; then
    echo "error (exit $rc); automatic rollback to $FAIL_ROLLBACK" >&2
    DRY=0
    rollback "$FAIL_ROLLBACK" || echo "automatic rollback failed" >&2
  fi
  exit $rc
}

if [ -n "$ROLLBACK_DIR" ]; then
  rollback "$ROLLBACK_DIR"
  exit 0
fi

trap on_err ERR

if [ "$DO_BACKUP" -eq 1 ]; then
  backup_now "$BACKUP_DIR"
  FAIL_ROLLBACK="$BACKUP_DIR"
fi
if [ "$DO_SERVICE" -eq 1 ]; then
  install_service
fi
if [ "$DO_NGINX" -eq 1 ]; then
  install_nginx
fi

echo "ALL_OK backup=${FAIL_ROLLBACK:-none} dry=$DRY"
