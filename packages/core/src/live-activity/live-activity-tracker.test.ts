import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  getClientIpFromHeaders,
  liveActivityTracker,
  wrapReadableStreamWithTracker,
} from './live-activity-tracker'

describe('LiveActivityTracker', () => {
  beforeEach(() => {
    liveActivityTracker.reset()
  })

  it('tracks active transfer bytes, speed, progress, and moves completed items to recent', () => {
    const handle = liveActivityTracker.startTransfer({
      kind: 'download',
      direction: 'outbound',
      label: 'project.zip',
      detail: 'ZIP (3 files)',
      totalBytes: 1000,
      clientIp: '32.221.205.32',
    })

    handle.recordBytes(400)

    const mid = liveActivityTracker.getEntries()
    expect(mid.active).toHaveLength(1)
    expect(mid.active[0]).toMatchObject({
      kind: 'download',
      status: 'active',
      direction: 'outbound',
      label: 'project.zip',
      bytesTransferred: 400,
      totalBytes: 1000,
      progressPercent: 40,
      clientIp: '32.221.205.32',
    })
    expect(mid.active[0].speedBytesPerSec).toBeGreaterThan(0)
    expect(mid.recent).toHaveLength(0)

    handle.recordBytes(600)
    handle.finish('completed')

    const done = liveActivityTracker.getEntries()
    expect(done.active).toHaveLength(0)
    expect(done.recent).toHaveLength(1)
    expect(done.recent[0]).toMatchObject({
      kind: 'download',
      status: 'completed',
      bytesTransferred: 1000,
      progressPercent: 100,
    })
  })

  it('wraps a Web ReadableStream and records all streamed bytes on completion', async () => {
    const handle = liveActivityTracker.startTransfer({
      kind: 'stream',
      direction: 'outbound',
      label: 'clip.mp4',
      totalBytes: 10,
    })

    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]))
        controller.enqueue(new Uint8Array([5, 6, 7, 8, 9, 10]))
        controller.close()
      },
    })

    const tracked = wrapReadableStreamWithTracker(source, handle)
    const reader = tracked.getReader()
    const chunks: Uint8Array[] = []
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) chunks.push(value)
    }

    expect(chunks.reduce((acc, c) => acc + c.byteLength, 0)).toBe(10)
    const entries = liveActivityTracker.getEntries()
    expect(entries.active).toHaveLength(0)
    expect(entries.recent).toHaveLength(1)
    expect(entries.recent[0].bytesTransferred).toBe(10)
    expect(entries.recent[0].status).toBe('completed')
  })

  it('extracts client IP from proxy headers in priority order', () => {
    expect(
      getClientIpFromHeaders(
        new Headers({
          'cf-connecting-ip': '1.1.1.1',
          'x-real-ip': '2.2.2.2',
          'x-forwarded-for': '3.3.3.3, 4.4.4.4',
        }),
      ),
    ).toBe('1.1.1.1')

    expect(
      getClientIpFromHeaders(
        new Headers({
          'x-real-ip': '2.2.2.2',
          'x-forwarded-for': '3.3.3.3, 4.4.4.4',
        }),
      ),
    ).toBe('2.2.2.2')

    expect(
      getClientIpFromHeaders(
        new Headers({
          'x-forwarded-for': '32.221.205.32, 172.18.0.14',
        }),
      ),
    ).toBe('32.221.205.32')
  })

  it('reads physical NIC throughput from /proc/net/dev format', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shumai-net-'))
    const netDevFile = path.join(tmpDir, 'dev')

    fs.writeFileSync(
      netDevFile,
      [
        'Inter-|   Receive                                                |  Transmit',
        ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
        '    lo: 999999999 100 0 0 0 0 0 0 999999999 100 0 0 0 0 0 0',
        '  eno1: 1000000 100 0 0 0 0 0 0 2000000 100 0 0 0 0 0 0',
        'veth12: 5000000 100 0 0 0 0 0 0 5000000 100 0 0 0 0 0 0',
      ].join('\n'),
    )

    const first = liveActivityTracker.readSystemNetworkThroughput(netDevFile)
    expect(first).toEqual({ iface: 'eno1', rxBytesPerSec: 0, txBytesPerSec: 0 })

    fs.writeFileSync(
      netDevFile,
      [
        'Inter-|   Receive                                                |  Transmit',
        ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
        '    lo: 999999999 100 0 0 0 0 0 0 999999999 100 0 0 0 0 0 0',
        '  eno1: 1500000 100 0 0 0 0 0 0 4000000 100 0 0 0 0 0 0',
      ].join('\n'),
    )

    const second = liveActivityTracker.readSystemNetworkThroughput(netDevFile)
    expect(second?.iface).toBe('eno1')
    expect(second?.rxBytesPerSec).toBeGreaterThan(0)
    expect(second?.txBytesPerSec).toBeGreaterThan(0)

    fs.rmSync(tmpDir, { recursive: true, force: true })
  })
})
