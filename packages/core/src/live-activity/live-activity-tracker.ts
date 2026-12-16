import * as fs from 'node:fs'
import { ulid } from 'ulid'
import type { LiveActivityDirection, LiveActivityKind, LiveActivityStatus } from '@shumai/dtos'

export interface StartLiveTransferInput {
  kind: LiveActivityKind
  direction: LiveActivityDirection
  label: string
  detail?: string | null
  storageKey?: string | null
  assetId?: string | null
  projectId?: string | null
  projectName?: string | null
  teamId?: string | null
  userId?: string | null
  userName?: string | null
  clientIp?: string | null
  totalBytes?: number | null
}

export interface LiveTransferMetadataPatch {
  label?: string
  detail?: string | null
  storageKey?: string | null
  assetId?: string | null
  projectId?: string | null
  projectName?: string | null
  teamId?: string | null
  userId?: string | null
  userName?: string | null
  totalBytes?: number | null
}

export interface TrackedTransferRecord {
  id: string
  kind: LiveActivityKind
  status: LiveActivityStatus
  direction: LiveActivityDirection
  label: string
  detail: string | null
  storageKey: string | null
  assetId: string | null
  projectId: string | null
  projectName: string | null
  teamId: string | null
  userId: string | null
  userName: string | null
  clientIp: string | null
  bytesTransferred: number
  totalBytes: number | null
  speedBytesPerSec: number
  progressPercent: number | null
  startedAt: string
  updatedAt: string
  completedAt: string | null
}

export interface LiveTransferHandle {
  readonly id: string
  recordBytes: (bytes: number) => void
  setMetadata: (patch: LiveTransferMetadataPatch) => void
  finish: (status?: 'completed' | 'failed', detail?: string | null) => void
}

interface ByteSample {
  ts: number
  bytes: number
}

interface InternalTransfer {
  id: string
  kind: LiveActivityKind
  status: LiveActivityStatus
  direction: LiveActivityDirection
  label: string
  detail: string | null
  storageKey: string | null
  assetId: string | null
  projectId: string | null
  projectName: string | null
  teamId: string | null
  userId: string | null
  userName: string | null
  clientIp: string | null
  bytesTransferred: number
  totalBytes: number | null
  startedAtMs: number
  updatedAtMs: number
  completedAtMs: number | null
  samples: ByteSample[]
  finalSpeedBytesPerSec: number | null
  finished: boolean
}

const SPEED_WINDOW_MS = 3000
const RECENT_TTL_MS = 5 * 60 * 1000
const MAX_RECENT_ITEMS = 100
const STALE_ACTIVE_TTL_MS = 120 * 1000
const MIN_RECENT_TRANSFER_BYTES = 64 * 1024

interface NetDevSample {
  ts: number
  iface: string
  rxBytes: number
  txBytes: number
}

export interface SystemNetThroughput {
  iface: string
  rxBytesPerSec: number
  txBytesPerSec: number
}

function isVirtualOrInternalIface(name: string): boolean {
  return (
    name === 'lo' ||
    name.startsWith('veth') ||
    name.startsWith('br-') ||
    name.startsWith('docker') ||
    name.startsWith('virbr') ||
    name.startsWith('tun') ||
    name.startsWith('tap')
  )
}

/**
 * Extracts the originating client IP address from common reverse-proxy headers.
 */
export function getClientIpFromHeaders(headers: Headers): string | null {
  const cfIp = headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp

  const realIp = headers.get('x-real-ip')?.trim()
  if (realIp) return realIp

  const forwardedFor = headers.get('x-forwarded-for')
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0]?.trim()
    if (first) return first
  }

  return null
}

/**
 * In-memory registry of live and recently completed network/media transfers.
 */
export class LiveActivityTracker {
  private active = new Map<string, InternalTransfer>()
  private recent: InternalTransfer[] = []
  private lastNetSample: NetDevSample | null = null

  startTransfer(input: StartLiveTransferInput): LiveTransferHandle {
    const now = Date.now()
    const id = ulid()
    const record: InternalTransfer = {
      id,
      kind: input.kind,
      status: 'active',
      direction: input.direction,
      label: input.label,
      detail: input.detail ?? null,
      storageKey: input.storageKey ?? null,
      assetId: input.assetId ?? null,
      projectId: input.projectId ?? null,
      projectName: input.projectName ?? null,
      teamId: input.teamId ?? null,
      userId: input.userId ?? null,
      userName: input.userName ?? null,
      clientIp: input.clientIp ?? null,
      bytesTransferred: 0,
      totalBytes: input.totalBytes ?? null,
      startedAtMs: now,
      updatedAtMs: now,
      completedAtMs: null,
      samples: [],
      finalSpeedBytesPerSec: null,
      finished: false,
    }

    this.active.set(id, record)

    return {
      id,
      recordBytes: (bytes: number) => {
        if (!Number.isFinite(bytes) || bytes <= 0 || record.finished) return
        const ts = Date.now()
        record.bytesTransferred += bytes
        record.updatedAtMs = ts
        record.samples.push({ ts, bytes })
        this.pruneSamples(record, ts)
      },
      setMetadata: (patch: LiveTransferMetadataPatch) => {
        if (patch.label !== undefined) record.label = patch.label
        if (patch.detail !== undefined) record.detail = patch.detail
        if (patch.storageKey !== undefined) record.storageKey = patch.storageKey
        if (patch.assetId !== undefined) record.assetId = patch.assetId
        if (patch.projectId !== undefined) record.projectId = patch.projectId
        if (patch.projectName !== undefined) record.projectName = patch.projectName
        if (patch.teamId !== undefined) record.teamId = patch.teamId
        if (patch.userId !== undefined) record.userId = patch.userId
        if (patch.userName !== undefined) record.userName = patch.userName
        if (patch.totalBytes !== undefined) record.totalBytes = patch.totalBytes
        record.updatedAtMs = Date.now()
      },
      finish: (status: 'completed' | 'failed' = 'completed', detail?: string | null) => {
        this.finishRecord(record, status, detail)
      },
    }
  }

  private pruneSamples(record: InternalTransfer, now: number): void {
    const cutoff = now - SPEED_WINDOW_MS
    while (record.samples.length > 0 && record.samples[0].ts < cutoff) {
      record.samples.shift()
    }
  }

  private computeSpeed(record: InternalTransfer, now: number): number {
    if (record.finished) {
      return record.finalSpeedBytesPerSec ?? 0
    }
    this.pruneSamples(record, now)
    if (record.samples.length === 0) return 0
    let sum = 0
    for (const s of record.samples) {
      sum += s.bytes
    }
    const elapsedMs = Math.max(500, Math.min(SPEED_WINDOW_MS, now - record.startedAtMs))
    return Math.round(sum / (elapsedMs / 1000))
  }

  private finishRecord(
    record: InternalTransfer,
    status: 'completed' | 'failed',
    detail?: string | null,
  ): void {
    if (record.finished) return
    const now = Date.now()
    record.finished = true
    record.status = status
    record.updatedAtMs = now
    record.completedAtMs = now
    if (detail !== undefined) {
      record.detail = detail
    }
    const durationSec = Math.max(0.1, (now - record.startedAtMs) / 1000)
    record.finalSpeedBytesPerSec = Math.round(record.bytesTransferred / durationSec)
    record.samples = []

    this.active.delete(record.id)

    const shouldSkipRecent =
      status === 'completed' &&
      record.kind === 'transfer' &&
      record.bytesTransferred < MIN_RECENT_TRANSFER_BYTES
    if (!shouldSkipRecent) {
      this.recent.unshift(record)
      if (this.recent.length > MAX_RECENT_ITEMS) {
        this.recent.length = MAX_RECENT_ITEMS
      }
    }
  }

  private pruneStale(now: number): void {
    for (const record of this.active.values()) {
      if (now - record.updatedAtMs > STALE_ACTIVE_TTL_MS) {
        this.finishRecord(record, 'completed')
      }
    }
    const recentCutoff = now - RECENT_TTL_MS
    this.recent = this.recent.filter((r) => (r.completedAtMs ?? r.updatedAtMs) >= recentCutoff)
  }

  private toTrackedRecord(record: InternalTransfer, now: number): TrackedTransferRecord {
    const totalBytes = record.totalBytes
    const progressPercent =
      totalBytes && totalBytes > 0
        ? Math.min(100, Math.round((record.bytesTransferred / totalBytes) * 100))
        : null

    return {
      id: record.id,
      kind: record.kind,
      status: record.status,
      direction: record.direction,
      label: record.label,
      detail: record.detail,
      storageKey: record.storageKey,
      assetId: record.assetId,
      projectId: record.projectId,
      projectName: record.projectName,
      teamId: record.teamId,
      userId: record.userId,
      userName: record.userName,
      clientIp: record.clientIp,
      bytesTransferred: record.bytesTransferred,
      totalBytes,
      speedBytesPerSec: this.computeSpeed(record, now),
      progressPercent,
      startedAt: new Date(record.startedAtMs).toISOString(),
      updatedAt: new Date(record.updatedAtMs).toISOString(),
      completedAt: record.completedAtMs ? new Date(record.completedAtMs).toISOString() : null,
    }
  }

  getEntries(now: number = Date.now()): {
    active: TrackedTransferRecord[]
    recent: TrackedTransferRecord[]
  } {
    this.pruneStale(now)
    const active = Array.from(this.active.values())
      .sort((a, b) => b.startedAtMs - a.startedAtMs)
      .map((r) => this.toTrackedRecord(r, now))
    const recent = this.recent.map((r) => this.toTrackedRecord(r, now))
    return { active, recent }
  }

  /**
   * Reads host network RX/TX rates from `/proc/net/dev` on Linux hosts.
   */
  readSystemNetworkThroughput(procNetDevPath: string = '/proc/net/dev'): SystemNetThroughput | null {
    try {
      if (!fs.existsSync(procNetDevPath)) return null
      const raw = fs.readFileSync(procNetDevPath, 'utf8')
      const now = Date.now()
      let bestIface: { iface: string; rxBytes: number; txBytes: number; total: number } | null =
        null

      for (const line of raw.split('\n')) {
        const colonIdx = line.indexOf(':')
        if (colonIdx === -1) continue
        const iface = line.slice(0, colonIdx).trim()
        if (!iface || isVirtualOrInternalIface(iface)) continue
        const cols = line
          .slice(colonIdx + 1)
          .trim()
          .split(/\s+/)
        if (cols.length < 9) continue
        const rxBytes = Number(cols[0])
        const txBytes = Number(cols[8])
        if (!Number.isFinite(rxBytes) || !Number.isFinite(txBytes)) continue
        const total = rxBytes + txBytes
        if (!bestIface || total > bestIface.total) {
          bestIface = { iface, rxBytes, txBytes, total }
        }
      }

      if (!bestIface) return null

      const prev = this.lastNetSample
      this.lastNetSample = {
        ts: now,
        iface: bestIface.iface,
        rxBytes: bestIface.rxBytes,
        txBytes: bestIface.txBytes,
      }

      if (!prev || prev.iface !== bestIface.iface) {
        return { iface: bestIface.iface, rxBytesPerSec: 0, txBytesPerSec: 0 }
      }

      const dtSec = Math.max(0.001, (now - prev.ts) / 1000)
      const rxDelta = Math.max(0, bestIface.rxBytes - prev.rxBytes)
      const txDelta = Math.max(0, bestIface.txBytes - prev.txBytes)

      return {
        iface: bestIface.iface,
        rxBytesPerSec: Math.round(rxDelta / dtSec),
        txBytesPerSec: Math.round(txDelta / dtSec),
      }
    } catch {
      return null
    }
  }

  /**
   * Clears all tracked active and recent records (for testing).
   */
  reset(): void {
    this.active.clear()
    this.recent = []
    this.lastNetSample = null
  }
}

export const liveActivityTracker = new LiveActivityTracker()

/**
 * Wraps a Web ReadableStream to report transferred bytes and completion to a LiveTransferHandle.
 */
export function wrapReadableStreamWithTracker(
  stream: ReadableStream<Uint8Array>,
  handle: LiveTransferHandle,
): ReadableStream<Uint8Array> {
  const reader = stream.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          handle.finish('completed')
          controller.close()
          return
        }
        if (value) {
          handle.recordBytes(value.byteLength)
          controller.enqueue(value)
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Stream read failed'
        handle.finish('failed', message)
        controller.error(err)
      }
    },
    async cancel(reason) {
      handle.finish('completed')
      await reader.cancel(reason).catch(() => {})
    },
  })
}
