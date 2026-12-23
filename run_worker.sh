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

exec "$HOME/.local/bin/shumai-transcode"
