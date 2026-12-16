import { prisma, TaskStatus, WorkflowTaskStatus, WorkflowTaskType } from '@shumai/db'
import type {
  LiveActivityItem,
  LiveActivityKind,
  LiveActivitySnapshotResponse,
  LiveActivityStatus,
} from '@shumai/dtos'
import { LruTtlCache } from '../cache/lru-ttl-cache'
import { liveActivityTracker, type TrackedTransferRecord } from './live-activity-tracker'

const RECENT_DB_WINDOW_MS = 5 * 60 * 1000
const STORAGE_KEY_CACHE_TTL_MS = 5 * 60 * 1000

const TRANSCODE_WORKFLOW_TYPES: WorkflowTaskType[] = [
  WorkflowTaskType.transcode,
  WorkflowTaskType.transcode_video,
  WorkflowTaskType.transcode_image,
  WorkflowTaskType.transcode_pdf,
  WorkflowTaskType.transcode_pdf_pages,
  WorkflowTaskType.transcode_screenshot,
  WorkflowTaskType.transcode_image_annotation,
  WorkflowTaskType.transcode_watermark,
  WorkflowTaskType.transcode_3d,
  WorkflowTaskType.transcode_video_chunks,
]

const TRANSFER_WORKFLOW_TYPES: WorkflowTaskType[] = [
  WorkflowTaskType.archive_asset,
  WorkflowTaskType.restore_asset,
]

const ALL_MONITORED_WORKFLOW_TYPES: WorkflowTaskType[] = [
  ...TRANSCODE_WORKFLOW_TYPES,
  ...TRANSFER_WORKFLOW_TYPES,
]

interface CachedKeyMeta {
  assetId: string
  assetName: string
  projectId: string | null
  projectName: string | null
  teamId: string | null
}

function mapTaskStatus(status: TaskStatus | WorkflowTaskStatus | null): LiveActivityStatus {
  switch (status) {
    case 'processing':
    case 'uploading':
      return 'active'
    case 'pending':
      return 'pending'
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    default:
      return 'pending'
  }
}

function extractWorkflowProgress(payload: unknown, output: unknown): number | null {
  for (const source of [output, payload]) {
    if (source && typeof source === 'object') {
      const record = source as Record<string, unknown>
      if (typeof record.progress === 'number' && Number.isFinite(record.progress)) {
        return Math.max(0, Math.min(100, Math.round(record.progress)))
      }
      if (typeof record.percent === 'number' && Number.isFinite(record.percent)) {
        return Math.max(0, Math.min(100, Math.round(record.percent)))
      }
    }
  }
  return null
}

function normalizeTrackedRecord(
  record: TrackedTransferRecord,
  meta?: CachedKeyMeta | null,
): LiveActivityItem {
  return {
    id: record.id,
    kind: record.kind,
    status: record.status,
    direction: record.direction,
    label: meta?.assetName ?? record.label,
    detail: record.detail,
    assetId: record.assetId ?? meta?.assetId ?? null,
    projectId: record.projectId ?? meta?.projectId ?? null,
    projectName: record.projectName ?? meta?.projectName ?? null,
    userId: record.userId,
    userName: record.userName,
    clientIp: record.clientIp,
    bytesTransferred: record.bytesTransferred,
    totalBytes: record.totalBytes,
    speedBytesPerSec: record.speedBytesPerSec,
    progressPercent: record.progressPercent,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt,
  }
}

/**
 * Aggregates live streams, uploads, downloads, transcodes, and transfers for the team dashboard.
 */
export class LiveActivityService {
  private storageKeyCache = new LruTtlCache<string, CachedKeyMeta | null>(10000)

  private async resolveStorageKeys(keys: string[]): Promise<Map<string, CachedKeyMeta | null>> {
    const result = new Map<string, CachedKeyMeta | null>()
    const missing: string[] = []

    for (const key of keys) {
      const cached = this.storageKeyCache.get(key)
      if (cached !== undefined) {
        result.set(key, cached)
      } else {
        missing.push(key)
      }
    }

    if (missing.length > 0) {
      const rows = await prisma.storageKey.findMany({
        where: { key: { in: missing } },
        select: {
          key: true,
          assets: {
            take: 1,
            select: {
              id: true,
              name: true,
              projectId: true,
              project: {
                select: {
                  id: true,
                  name: true,
                  teamId: true,
                },
              },
            },
          },
        },
      })

      const foundKeys = new Set<string>()
      for (const row of rows) {
        foundKeys.add(row.key)
        const asset = row.assets[0]
        const meta: CachedKeyMeta | null = asset
          ? {
              assetId: asset.id,
              assetName: asset.name,
              projectId: asset.projectId,
              projectName: asset.project?.name ?? null,
              teamId: asset.project?.teamId ?? null,
            }
          : null
        this.storageKeyCache.set(row.key, meta, STORAGE_KEY_CACHE_TTL_MS)
        result.set(row.key, meta)
      }

      for (const key of missing) {
        if (!foundKeys.has(key)) {
          this.storageKeyCache.set(key, null, 60 * 1000)
          result.set(key, null)
        }
      }
    }

    return result
  }

  async getSnapshot(teamId: string): Promise<LiveActivitySnapshotResponse> {
    const now = Date.now()
    const recentCutoff = new Date(now - RECENT_DB_WINDOW_MS)

    const teamProjects = await prisma.project.findMany({
      where: { teamId },
      select: { id: true, name: true },
    })
    const projectIds = teamProjects.map((p) => p.id)
    const projectNameMap = new Map(teamProjects.map((p) => [p.id, p.name]))

    // 1. Live in-memory network/stream/upload/download/transfer entries
    const tracked = liveActivityTracker.getEntries(now)
    const keysToResolve = new Set<string>()
    for (const item of [...tracked.active, ...tracked.recent]) {
      if (item.storageKey && !item.assetId) {
        keysToResolve.add(item.storageKey)
      }
    }
    const keyMetaMap =
      keysToResolve.size > 0
        ? await this.resolveStorageKeys(Array.from(keysToResolve))
        : new Map<string, CachedKeyMeta | null>()

    const filterAndNormalizeTracked = (items: TrackedTransferRecord[]): LiveActivityItem[] => {
      const normalized: LiveActivityItem[] = []
      for (const item of items) {
        const meta = item.storageKey ? keyMetaMap.get(item.storageKey) : null
        const resolvedTeamId = item.teamId ?? meta?.teamId ?? null
        if (resolvedTeamId && resolvedTeamId !== teamId) {
          continue
        }
        normalized.push(normalizeTrackedRecord(item, meta))
      }
      return normalized
    }

    const activeItems: LiveActivityItem[] = filterAndNormalizeTracked(tracked.active)
    const recentItems: LiveActivityItem[] = filterAndNormalizeTracked(tracked.recent)

    // 2. Active & recent Upload Tasks from DB (team-scoped)
    if (projectIds.length > 0) {
      const uploadTasks = await prisma.task.findMany({
        where: {
          type: 'upload',
          assets: {
            some: {
              projectId: { in: projectIds },
            },
          },
          OR: [
            { status: { in: [TaskStatus.pending, TaskStatus.uploading] } },
            { updatedAt: { gte: recentCutoff } },
          ],
        },
        orderBy: { updatedAt: 'desc' },
        take: 30,
        select: {
          id: true,
          name: true,
          status: true,
          total: true,
          uploaded: true,
          createdAt: true,
          updatedAt: true,
          creator: {
            select: { id: true, name: true },
          },
          assets: {
            take: 1,
            select: {
              id: true,
              projectId: true,
              sizeByte: true,
            },
          },
        },
      })

      for (const task of uploadTasks) {
        const status = mapTaskStatus(task.status)
        const totalFiles = task.total ?? 0
        const uploadedFiles = task.uploaded ?? 0
        const firstAsset = task.assets[0]
        const projectId = firstAsset?.projectId ?? null
        const progressPercent =
          totalFiles > 0 ? Math.min(100, Math.round((uploadedFiles / totalFiles) * 100)) : null

        const item: LiveActivityItem = {
          id: `upload-task:${task.id}`,
          kind: 'upload',
          status,
          direction: 'inbound',
          label: task.name || 'Upload',
          detail: totalFiles > 0 ? `${uploadedFiles}/${totalFiles} files` : 'Upload task',
          assetId: firstAsset?.id ?? null,
          projectId,
          projectName: projectId ? (projectNameMap.get(projectId) ?? null) : null,
          userId: task.creator?.id ?? null,
          userName: task.creator?.name ?? null,
          clientIp: null,
          bytesTransferred: 0,
          totalBytes: firstAsset?.sizeByte ? Number(firstAsset.sizeByte) : null,
          speedBytesPerSec: 0,
          progressPercent,
          startedAt: task.createdAt.toISOString(),
          updatedAt: task.updatedAt.toISOString(),
          completedAt:
            status === 'completed' || status === 'failed' ? task.updatedAt.toISOString() : null,
        }

        if (status === 'active' || status === 'pending') {
          activeItems.push(item)
        } else {
          recentItems.push(item)
        }
      }
    }

    // 3. Active & recent Transcode and Storage Transfer WorkflowTasks
    const workflowTasks = await prisma.workflowTask.findMany({
      where: {
        type: { in: ALL_MONITORED_WORKFLOW_TYPES },
        AND: [
          {
            OR: [
              { teamId },
              ...(projectIds.length > 0 ? [{ projectId: { in: projectIds } }] : []),
            ],
          },
          {
            OR: [
              { status: { in: [WorkflowTaskStatus.pending, WorkflowTaskStatus.processing] } },
              { updatedAt: { gte: recentCutoff } },
            ],
          },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: 40,
      select: {
        id: true,
        type: true,
        status: true,
        projectId: true,
        assetId: true,
        payload: true,
        output: true,
        createdAt: true,
        updatedAt: true,
      },
    })

    if (workflowTasks.length > 0) {
      const assetIds = [...new Set(workflowTasks.map((w) => w.assetId).filter(Boolean))]
      const assets =
        assetIds.length > 0
          ? await prisma.asset.findMany({
              where: { id: { in: assetIds } },
              select: { id: true, name: true, sizeByte: true, projectId: true },
            })
          : []
      const assetMap = new Map(assets.map((a) => [a.id, a]))

      for (const wt of workflowTasks) {
        const asset = assetMap.get(wt.assetId)
        const effectiveProjectId = wt.projectId ?? asset?.projectId ?? null
        const status = mapTaskStatus(wt.status)
        const isTransfer = wt.type !== null && TRANSFER_WORKFLOW_TYPES.includes(wt.type)
        const kind: LiveActivityKind = isTransfer ? 'transfer' : 'transcode'
        const fileSize = asset?.sizeByte ? Number(asset.sizeByte) : null

        const item: LiveActivityItem = {
          id: `workflow-task:${wt.id}`,
          kind,
          status,
          direction: 'internal',
          label: asset?.name ?? wt.assetId,
          detail: wt.type ?? kind,
          assetId: wt.assetId,
          projectId: effectiveProjectId,
          projectName: effectiveProjectId ? (projectNameMap.get(effectiveProjectId) ?? null) : null,
          userId: null,
          userName: null,
          clientIp: null,
          bytesTransferred: status === 'completed' && fileSize ? fileSize : 0,
          totalBytes: fileSize,
          speedBytesPerSec: 0,
          progressPercent:
            status === 'completed' ? 100 : extractWorkflowProgress(wt.payload, wt.output),
          startedAt: wt.createdAt.toISOString(),
          updatedAt: wt.updatedAt.toISOString(),
          completedAt:
            status === 'completed' || status === 'failed' ? wt.updatedAt.toISOString() : null,
        }

        if (status === 'active' || status === 'pending') {
          activeItems.push(item)
        } else {
          recentItems.push(item)
        }
      }
    }

    // Sort active (active first, then pending, newest first) & recent (newest first)
    activeItems.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    })
    recentItems.sort(
      (a, b) =>
        new Date(b.completedAt ?? b.updatedAt).getTime() -
        new Date(a.completedAt ?? a.updatedAt).getTime(),
    )

    // 4. Summary & System Network Throughput
    let activeStreams = 0
    let activeUploads = 0
    let activeDownloads = 0
    let activeTranscodes = 0
    let activeTransfers = 0
    let inboundBytesPerSec = 0
    let outboundBytesPerSec = 0

    for (const item of activeItems) {
      switch (item.kind) {
        case 'stream':
          activeStreams++
          break
        case 'upload':
          activeUploads++
          break
        case 'download':
          activeDownloads++
          break
        case 'transcode':
          activeTranscodes++
          break
        case 'transfer':
          activeTransfers++
          break
      }
      if (item.direction === 'inbound') {
        inboundBytesPerSec += item.speedBytesPerSec
      } else if (item.direction === 'outbound') {
        outboundBytesPerSec += item.speedBytesPerSec
      }
    }

    const sysNet = liveActivityTracker.readSystemNetworkThroughput()

    return {
      timestamp: new Date(now).toISOString(),
      summary: {
        activeStreams,
        activeUploads,
        activeDownloads,
        activeTranscodes,
        activeTransfers,
        inboundBytesPerSec,
        outboundBytesPerSec,
        totalActiveBytesPerSec: inboundBytesPerSec + outboundBytesPerSec,
        systemNetRxBytesPerSec: sysNet?.rxBytesPerSec ?? null,
        systemNetTxBytesPerSec: sysNet?.txBytesPerSec ?? null,
        systemNetInterface: sysNet?.iface ?? null,
      },
      active: activeItems,
      recent: recentItems.slice(0, 50),
    }
  }
}

export const liveActivityService = new LiveActivityService()
