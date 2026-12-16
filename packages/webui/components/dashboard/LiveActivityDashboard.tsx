import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { client } from '@/ui/api/client'
import { m } from '@/ui/paraglide/messages.js'
import { formatSize } from '@/ui/lib/format'
import { formatTimeAgo } from '@/ui/lib/time'
import type {
  LiveActivityItem,
  LiveActivityKind,
  LiveActivitySnapshotResponse,
} from '@shumai/dtos'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/ui/components/ui/table'
import { Badge } from '@/ui/components/ui/badge'
import { Button } from '@/ui/components/ui/button'
import { Progress } from '@/ui/components/ui/progress'
import {
  Activity,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Clapperboard,
  Film,
  Loader2,
  Pause,
  Play,
  Radio,
  RotateCw,
} from 'lucide-react'

interface LiveActivityDashboardProps {
  teamId: string
}

type FilterKind = 'all' | LiveActivityKind

function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 B/s'
  return `${formatSize(bytesPerSec)}/s`
}

function formatDuration(startIso: string, endIso?: string | null): string {
  const start = new Date(startIso).getTime()
  const end = endIso ? new Date(endIso).getTime() : Date.now()
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '-'
  const totalSec = Math.max(0, Math.floor((end - start) / 1000))
  const hours = Math.floor(totalSec / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

function getKindMeta(kind: LiveActivityKind) {
  switch (kind) {
    case 'stream':
      return {
        label: m.activity_kind_stream(),
        icon: Film,
        className: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20',
      }
    case 'upload':
      return {
        label: m.activity_kind_upload(),
        icon: ArrowUpFromLine,
        className: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20',
      }
    case 'download':
      return {
        label: m.activity_kind_download(),
        icon: ArrowDownToLine,
        className:
          'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
      }
    case 'transcode':
      return {
        label: m.activity_kind_transcode(),
        icon: Clapperboard,
        className: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
      }
    case 'transfer':
      return {
        label: m.activity_kind_transfer(),
        icon: ArrowLeftRight,
        className: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20',
      }
  }
}

function KindBadge({ kind }: { kind: LiveActivityKind }) {
  const meta = getKindMeta(kind)
  const Icon = meta.icon
  return (
    <Badge variant="outline" className={`gap-1.5 font-mono text-xs ${meta.className}`}>
      <Icon className="h-3 w-3" />
      {meta.label}
    </Badge>
  )
}

function StatusBadge({ status }: { status: LiveActivityItem['status'] }) {
  switch (status) {
    case 'active':
      return (
        <Badge
          variant="outline"
          className="bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20 font-mono text-xs gap-1.5"
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          active
        </Badge>
      )
    case 'pending':
      return (
        <Badge
          variant="outline"
          className="bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-500/20 font-mono text-xs"
        >
          pending
        </Badge>
      )
    case 'completed':
      return (
        <Badge
          variant="outline"
          className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 font-mono text-xs"
        >
          completed
        </Badge>
      )
    case 'failed':
      return (
        <Badge
          variant="outline"
          className="bg-destructive/10 text-destructive border-destructive/20 font-mono text-xs"
        >
          failed
        </Badge>
      )
  }
}

export function LiveActivityDashboard({ teamId }: LiveActivityDashboardProps) {
  const [isLive, setIsLive] = useState(true)
  const [filterKind, setFilterKind] = useState<FilterKind>('all')

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['teams', teamId, 'live-activity'],
    queryFn: async () => {
      const res = await client.api.teams[':teamId']['live-activity'].$get({
        param: { teamId },
      })
      if (!res.ok) throw new Error('Failed to fetch live activity')
      return (await res.json()) as LiveActivitySnapshotResponse
    },
    enabled: !!teamId,
    refetchInterval: isLive ? 2000 : false,
  })

  const filteredActive = useMemo(() => {
    const items = data?.active ?? []
    if (filterKind === 'all') return items
    return items.filter((item) => item.kind === filterKind)
  }, [data?.active, filterKind])

  const filteredRecent = useMemo(() => {
    const items = data?.recent ?? []
    if (filterKind === 'all') return items
    return items.filter((item) => item.kind === filterKind)
  }, [data?.recent, filterKind])

  const filterCounts = useMemo(() => {
    const active = data?.active ?? []
    const counts: Record<FilterKind, number> = {
      all: active.length,
      stream: 0,
      upload: 0,
      download: 0,
      transcode: 0,
      transfer: 0,
    }
    for (const item of active) {
      counts[item.kind]++
    }
    return counts
  }, [data?.active])

  const summary = data?.summary

  const filterTabs: { id: FilterKind; label: string }[] = [
    { id: 'all', label: m.activity_kind_all() },
    { id: 'stream', label: m.active_streams() },
    { id: 'upload', label: m.active_uploads() },
    { id: 'download', label: m.active_downloads() },
    { id: 'transcode', label: m.active_transcodes() },
    { id: 'transfer', label: m.active_transfers() },
  ]

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">{m.live_activity()}</h1>
            <Badge
              variant="outline"
              className={
                isLive
                  ? 'gap-1.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                  : 'gap-1.5 text-muted-foreground'
              }
            >
              <Radio className={`h-3 w-3 ${isLive ? 'animate-pulse' : ''}`} />
              {isLive ? m.live_status_polling() : m.live_status_paused()}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1">{m.live_activity_description()}</p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsLive((prev) => !prev)}
            className="gap-1.5"
          >
            {isLive ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                {m.pause_live()}
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                {m.resume_live()}
              </>
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="gap-1.5"
          >
            <RotateCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            {m.refresh_activity()}
          </Button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>{m.live_throughput()}</span>
              <Activity className="h-4 w-4 text-muted-foreground" />
            </CardDescription>
            <CardTitle className="text-xl font-mono tabular-nums">
              {formatSpeed(summary?.totalActiveBytesPerSec ?? 0)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground space-y-1">
            <div className="flex items-center justify-between font-mono">
              <span>↑ {m.outbound_rate()}</span>
              <span>{formatSpeed(summary?.outboundBytesPerSec ?? 0)}</span>
            </div>
            <div className="flex items-center justify-between font-mono">
              <span>↓ {m.inbound_rate()}</span>
              <span>{formatSpeed(summary?.inboundBytesPerSec ?? 0)}</span>
            </div>
            {summary?.systemNetInterface && (
              <div className="flex items-center justify-between font-mono pt-1 border-t border-border/50">
                <span>{m.host_nic_rate({ iface: summary.systemNetInterface })}</span>
                <span>
                  ↑{formatSpeed(summary.systemNetTxBytesPerSec ?? 0)} / ↓
                  {formatSpeed(summary.systemNetRxBytesPerSec ?? 0)}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>{m.active_streams()}</span>
              <Film className="h-4 w-4 text-purple-500" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono tabular-nums">
              {summary?.activeStreams ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            HLS / Video / Audio
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>{m.uploads_and_downloads()}</span>
              <ArrowLeftRight className="h-4 w-4 text-sky-500" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono tabular-nums">
              {summary?.activeUploads ?? 0} / {summary?.activeDownloads ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {m.active_uploads()} / {m.active_downloads()}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>{m.transcodes_and_transfers()}</span>
              <Clapperboard className="h-4 w-4 text-amber-500" />
            </CardDescription>
            <CardTitle className="text-2xl font-mono tabular-nums">
              {summary?.activeTranscodes ?? 0} / {summary?.activeTransfers ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {m.active_transcodes()} / {m.active_transfers()}
          </CardContent>
        </Card>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {filterTabs.map((tab) => {
          const isSelected = filterKind === tab.id
          return (
            <Button
              key={tab.id}
              variant={isSelected ? 'default' : 'outline'}
              size="sm"
              onClick={() => setFilterKind(tab.id)}
              className="gap-1.5"
            >
              <span>{tab.label}</span>
              <Badge
                variant={isSelected ? 'secondary' : 'outline'}
                className="ml-0.5 px-1.5 py-0 text-[10px] font-mono"
              >
                {filterCounts[tab.id]}
              </Badge>
            </Button>
          )
        })}
      </div>

      {/* Active Now Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            {m.active_now()} ({filteredActive.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : isError ? (
            <div className="py-8 text-center text-sm text-destructive">
              {m.failed_to_load_live_activity()}
            </div>
          ) : filteredActive.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {m.no_active_activity()}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{m.activity_col_type()}</TableHead>
                    <TableHead>{m.activity_col_item()}</TableHead>
                    <TableHead>{m.activity_col_source()}</TableHead>
                    <TableHead>{m.activity_col_progress()}</TableHead>
                    <TableHead className="text-right">{m.activity_col_speed()}</TableHead>
                    <TableHead className="text-right">{m.activity_col_elapsed()}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredActive.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <KindBadge kind={item.kind} />
                          {item.status === 'pending' && <StatusBadge status={item.status} />}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        <div className="font-medium truncate" title={item.label}>
                          {item.label}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {[item.projectName, item.detail].filter(Boolean).join(' · ') || '-'}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground font-mono">
                        {item.userName || item.clientIp || '-'}
                        {item.userName && item.clientIp ? ` (${item.clientIp})` : ''}
                      </TableCell>
                      <TableCell className="min-w-[160px]">
                        <div className="space-y-1">
                          {item.progressPercent !== null && item.progressPercent !== undefined ? (
                            <Progress value={item.progressPercent} className="h-1.5" />
                          ) : null}
                          <div className="text-xs font-mono text-muted-foreground">
                            {formatSize(item.bytesTransferred)}
                            {item.totalBytes ? ` / ${formatSize(item.totalBytes)}` : ''}
                            {item.progressPercent !== null && item.progressPercent !== undefined
                              ? ` (${item.progressPercent}%)`
                              : ''}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs whitespace-nowrap">
                        {item.speedBytesPerSec > 0 ? formatSpeed(item.speedBytesPerSec) : '-'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs text-muted-foreground whitespace-nowrap">
                        {formatDuration(item.startedAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent Activity (Last 5 min) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {m.recent_activity_window()} ({filteredRecent.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {filteredRecent.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {m.no_recent_activity()}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{m.activity_col_status()}</TableHead>
                    <TableHead>{m.activity_col_type()}</TableHead>
                    <TableHead>{m.activity_col_item()}</TableHead>
                    <TableHead>{m.activity_col_source()}</TableHead>
                    <TableHead className="text-right">{m.activity_col_size()}</TableHead>
                    <TableHead className="text-right">{m.activity_col_speed()}</TableHead>
                    <TableHead className="text-right">{m.activity_col_finished()}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRecent.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <StatusBadge status={item.status} />
                      </TableCell>
                      <TableCell>
                        <KindBadge kind={item.kind} />
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        <div className="font-medium truncate" title={item.label}>
                          {item.label}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {[item.projectName, item.detail].filter(Boolean).join(' · ') || '-'}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground font-mono">
                        {item.userName || item.clientIp || '-'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs whitespace-nowrap">
                        {item.bytesTransferred > 0
                          ? formatSize(item.bytesTransferred)
                          : item.totalBytes
                            ? formatSize(item.totalBytes)
                            : '-'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs whitespace-nowrap">
                        {item.speedBytesPerSec > 0 ? formatSpeed(item.speedBytesPerSec) : '-'}
                      </TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground whitespace-nowrap">
                        {formatTimeAgo(item.completedAt ?? item.updatedAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
