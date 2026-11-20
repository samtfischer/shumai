#!/bin/bash

# Check if watch mode requested: -w, --watch, or a numeric interval like 0.5
INTERVAL=0
WATCH_MODE=0

for arg in "$@"; do
    if [ "$arg" = "-w" ] || [ "$arg" = "--watch" ]; then
        WATCH_MODE=1
        if [ "$INTERVAL" = "0" ]; then INTERVAL=0.5; fi
    elif [[ "$arg" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
        WATCH_MODE=1
        INTERVAL="$arg"
    fi
done

render_status() {
    clear
    CURRENT_TIME=$(date +"%r")
    echo "=========================================================="
    echo "      SHUMAI DISTRIBUTED WORKER STATUS (MAC STUDIO)       "
    echo "                    $CURRENT_TIME                         "
    echo "=========================================================="
    echo ""

    # 1. Daemon Service Status
    echo "--- 1. DAEMON SERVICE ---"
    SERVICE_INFO=$(launchctl list | grep "com.samfischer.shumai-worker")
    if [ -n "$SERVICE_INFO" ]; then
        PID=$(echo "$SERVICE_INFO" | awk '{print $1}')
        STATUS=$(echo "$SERVICE_INFO" | awk '{print $2}')
        if [ "$PID" != "-" ]; then
            UPTIME=$(ps -p "$PID" -o etime= 2>/dev/null | xargs)
            MEM=$(ps -p "$PID" -o %mem= 2>/dev/null | xargs)
            echo " Daemon State : ACTIVE (PID: $PID, Uptime: $UPTIME, Memory: $MEM%)"
        else
            echo " Daemon State : IDLE / STOPPED (Exit code: $STATUS)"
        fi
    else
        echo " Daemon State : NOT LOADED in launchd"
    fi
    echo ""

    # 2. Active Transcode Workload (FFmpeg & Source Transfer)
    echo "--- 2. ACTIVE HARDWARE TRANSCODE (APPLE SILICON) ---"
    FFMPEG_PROCS=$(ps -eo pid,%cpu,%mem,command | grep '[f]fmpeg' | grep -v 'status.sh')
    if [ -n "$FFMPEG_PROCS" ]; then
        echo "$FFMPEG_PROCS" | while read -r line; do
            FPID=$(echo "$line" | awk '{print $1}')
            FCPU=$(echo "$line" | awk '{print $2}')
            FMEM=$(echo "$line" | awk '{print $3}')
            
            # Extract output target
            OUT_TARGET="transcoding..."
            if echo "$line" | grep -q "1080p"; then OUT_TARGET="1080p Proxy"; fi
            if echo "$line" | grep -q "720p"; then OUT_TARGET="720p Proxy"; fi
            if echo "$line" | grep -q "480p"; then OUT_TARGET="480p Proxy"; fi
            if echo "$line" | grep -q "180p"; then OUT_TARGET="180p Preview Proxy"; fi
            if echo "$line" | grep -q "hls"; then OUT_TARGET="HLS Stream (fmp4)"; fi
            if echo "$line" | grep -q "sprite"; then OUT_TARGET="Scrub Sprite (WebP)"; fi
            if echo "$line" | grep -q "poster"; then OUT_TARGET="Poster Thumbnail (WebP)"; fi
            
            echo " [PID $FPID] CPU: ${FCPU}% | Memory: ${FMEM}% | Target: $OUT_TARGET"
        done
    else
        # Check if worker is staging/transferring source media to local SSD
        TRANSFER_FILE=$(ls -t ${TMPDIR:-/tmp/}transcode-*/* 2>/dev/null | head -n 1)
        if [ -n "$TRANSFER_FILE" ] && [ -f "$TRANSFER_FILE" ]; then
            FNAME=$(basename "$TRANSFER_FILE")
            CURR_BYTES=$(stat -f "%z" "$TRANSFER_FILE" 2>/dev/null || echo 0)
            CURR_GB=$(awk "BEGIN {printf \"%.2f\", $CURR_BYTES / 1073741824}")
            
            # Look up expected size from active task in DB
            TOTAL_GB=$(python3 -c "
import sys
try:
    f = open('/tmp/shumai_last_expected_size', 'r')
    print(f.read().strip())
except:
    print('0')
" 2>/dev/null)
            
            echo " State        : STAGING SOURCE MEDIA TO LOCAL NVMe SSD"
            echo " File         : $FNAME"
            if [ -n "$TOTAL_GB" ] && [ "$TOTAL_GB" != "0" ]; then
                PCT=$(awk "BEGIN {if ($TOTAL_GB > 0) printf \"%.1f\", ($CURR_GB / $TOTAL_GB) * 100; else print 0}")
                BARS=$(awk "BEGIN {printf \"%d\", $PCT / 4}")
                BAR_STR=$(python3 -c "b = int($BARS); print('='*b + '>' + ' '*(25-b))" 2>/dev/null)
                echo " Transfer     : [${BAR_STR}] ${PCT}% (${CURR_GB} GB / ${TOTAL_GB} GB)"
            else
                echo " Staged       : ${CURR_GB} GB transferred so far (FFmpeg renders immediately after)"
            fi
        else
            echo " No active FFmpeg rendering right now (idle)."
        fi
    fi
    echo ""

    # 3. Database Task & Queue Status (Fast direct query)
    echo "--- 3. TRANSCODE QUEUE & RECENT ACTIVITY ---"
    /opt/homebrew/bin/bun -e '
    import { Client } from "pg";
    import * as fs from "fs";
    const client = new Client({
      connectionString: "postgres://shumai:f85d3684fafe535649ac3f5071fdda32@192.168.1.236:5432/shumai_db?sslmode=disable",
      connectionTimeoutMillis: 1000
    });
    try {
      await client.connect();
      const res = await client.query("SELECT status, count(*) FROM dbos.workflow_status WHERE queue_name = \$1 GROUP BY status", ["transcode_queue"]);
      const counts = Object.fromEntries(res.rows.map(r => [r.status, r.count]));
      console.log(` Active (Pending) : ${counts["PENDING"] || 0}`);
      console.log(` In Queue         : ${counts["ENQUEUED"] || 0}`);
      console.log(` Completed Total  : ${counts["SUCCESS"] || 0}`);
      if (counts["ERROR"]) {
        console.log(` Failed Total     : ${counts["ERROR"]}`);
      }
      
      // Save total size of active asset for progress bar
      if (counts["PENDING"] > 0) {
        const assetRes = await client.query("SELECT a.size_byte FROM workflow_tasks t JOIN assets a ON t.asset_id = a.id WHERE t.status = \$1 LIMIT 1", ["processing"]);
        if (assetRes.rows.length > 0 && assetRes.rows[0].size_byte) {
          const gb = (Number(assetRes.rows[0].size_byte) / 1073741824).toFixed(2);
          fs.writeFileSync("/tmp/shumai_last_expected_size", gb);
        }
      } else {
        try { fs.unlinkSync("/tmp/shumai_last_expected_size"); } catch {}
      }
      
      await client.end();
    } catch {
      console.log(" (DB status updating...)");
    }
    ' 2>/dev/null

    echo ""
    echo "=========================================================="
    if [ "$WATCH_MODE" = "1" ]; then
        echo " Auto-refreshing every ${INTERVAL}s. Press Ctrl+C to exit."
    else
        echo " Run 'shumai-status -w' for live auto-refresh (every 0.5s)"
    fi
    echo "=========================================================="
}

if [ "$WATCH_MODE" = "1" ]; then
    trap "echo ''; exit 0" SIGINT SIGTERM
    while true; do
        render_status
        sleep "$INTERVAL"
    done
else
    render_status
fi
