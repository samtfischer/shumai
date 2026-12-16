import { z } from 'zod'

export const liveActivityKindSchema = z.enum([
  'stream',
  'upload',
  'download',
  'transcode',
  'transfer',
])
export type LiveActivityKind = z.infer<typeof liveActivityKindSchema>

export const liveActivityStatusSchema = z.enum(['active', 'pending', 'completed', 'failed'])
export type LiveActivityStatus = z.infer<typeof liveActivityStatusSchema>

export const liveActivityDirectionSchema = z.enum(['inbound', 'outbound', 'internal'])
export type LiveActivityDirection = z.infer<typeof liveActivityDirectionSchema>

export const liveActivityItemSchema = z.object({
  id: z.string(),
  kind: liveActivityKindSchema,
  status: liveActivityStatusSchema,
  direction: liveActivityDirectionSchema,
  label: z.string(),
  detail: z.string().nullable().optional(),
  assetId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  projectName: z.string().nullable().optional(),
  userId: z.string().nullable().optional(),
  userName: z.string().nullable().optional(),
  clientIp: z.string().nullable().optional(),
  bytesTransferred: z.number(),
  totalBytes: z.number().nullable().optional(),
  speedBytesPerSec: z.number(),
  progressPercent: z.number().nullable().optional(),
  startedAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable().optional(),
})
export type LiveActivityItem = z.infer<typeof liveActivityItemSchema>

export const liveActivitySummarySchema = z.object({
  activeStreams: z.number(),
  activeUploads: z.number(),
  activeDownloads: z.number(),
  activeTranscodes: z.number(),
  activeTransfers: z.number(),
  inboundBytesPerSec: z.number(),
  outboundBytesPerSec: z.number(),
  totalActiveBytesPerSec: z.number(),
  systemNetRxBytesPerSec: z.number().nullable().optional(),
  systemNetTxBytesPerSec: z.number().nullable().optional(),
  systemNetInterface: z.string().nullable().optional(),
})
export type LiveActivitySummary = z.infer<typeof liveActivitySummarySchema>

export const liveActivitySnapshotResponseSchema = z.object({
  timestamp: z.string(),
  summary: liveActivitySummarySchema,
  active: z.array(liveActivityItemSchema),
  recent: z.array(liveActivityItemSchema),
})
export type LiveActivitySnapshotResponse = z.infer<typeof liveActivitySnapshotResponseSchema>
