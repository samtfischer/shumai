#!/bin/bash
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# Wait for the network share to be mounted
while [ ! -d "/Volumes/shumai_pool" ]; do
    echo "Waiting for /Volumes/shumai_pool to mount..."
    sleep 5
done

cd "$HOME/shumai-worker"

exec /opt/homebrew/bin/bun run apps/transcode/src/index.ts
