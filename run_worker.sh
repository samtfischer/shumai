#!/bin/bash
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# Wait for the network share to be mounted at either standard path
while true; do
    if [ -d "/Volumes/shumai_pool/shumai" ]; then
        SHUMAI_MOUNT="/Volumes/shumai_pool"
        break
    elif [ -d "$HOME/Volumes/shumai_pool/shumai" ]; then
        SHUMAI_MOUNT="$HOME/Volumes/shumai_pool"
        break
    fi
    echo "Waiting for shumai_pool to mount..."
    sleep 5
done

cd "$HOME/shumai-worker"
# Keep data symlink pointed at the active mount point
if [ -L "$HOME/shumai-worker/data" ] && [ "$(readlink "$HOME/shumai-worker/data")" != "$SHUMAI_MOUNT" ]; then
    ln -sfn "$SHUMAI_MOUNT" "$HOME/shumai-worker/data"
fi

set -a
source "$HOME/shumai-worker/.env"
set +a

# Choose local vs external SSD scratch directory based on priority and free space
LOCAL_TMP="${SHUMAI_LOCAL_TMP:-$HOME/.cache/shumai-tmp}"
EXTERNAL_TMP="${SHUMAI_EXTERNAL_TMP:-/Volumes/ThunderBlade/.shumai-tmp}"
MIN_LOCAL_FREE_GB="${SHUMAI_LOCAL_MIN_FREE_GB:-200}"
PRIORITY="${SHUMAI_SCRATCH_PRIORITY:-local_first}"

get_free_gb() {
    local target="$1"
    if [ ! -e "$target" ]; then
        target="$(dirname "$target")"
    fi
    df -k "$target" 2>/dev/null | awk 'NR==2 {print int($4/1024/1024)}'
}

local_free_gb=$(get_free_gb "/System/Volumes/Data")
external_mounted=0
external_free_gb=0
if [ -d "$(dirname "$EXTERNAL_TMP")" ]; then
    external_mounted=1
    external_free_gb=$(get_free_gb "$(dirname "$EXTERNAL_TMP")")
fi

CHOSEN_TMP="$LOCAL_TMP"
if [ "$PRIORITY" = "external_first" ] && [ "$external_mounted" -eq 1 ]; then
    CHOSEN_TMP="$EXTERNAL_TMP"
elif [ "$PRIORITY" = "most_free" ] && [ "$external_mounted" -eq 1 ] && [ "${external_free_gb:-0}" -gt "${local_free_gb:-0}" ]; then
    CHOSEN_TMP="$EXTERNAL_TMP"
elif [ "${local_free_gb:-0}" -lt "$MIN_LOCAL_FREE_GB" ] && [ "$external_mounted" -eq 1 ]; then
    CHOSEN_TMP="$EXTERNAL_TMP"
fi

mkdir -p "$CHOSEN_TMP"
export TMPDIR="$CHOSEN_TMP"
export TEMP_DIR="$CHOSEN_TMP"
echo "Using scratch TMPDIR=$TMPDIR (priority=$PRIORITY, local=${local_free_gb:-?}GB free, external=${external_free_gb:-?}GB free)"

exec env TMPDIR="$CHOSEN_TMP" TEMP_DIR="$CHOSEN_TMP" /opt/homebrew/bin/bun run "$HOME/shumai-worker/apps/transcode/src/index.ts"
