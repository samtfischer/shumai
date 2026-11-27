import React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { client } from '@/ui/api/client'
import { m } from '@/ui/paraglide/messages.js'
import { formatTimeAgo } from '@/ui/lib/time'
import { ScrollArea } from '@/ui/components/ui/scroll-area'
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/components/ui/avatar'
import {
  Eye,
  Download,
  Share2,
  Edit3,
  Layers,
  FolderInput,
  UploadCloud,
  MessageSquare,
  CheckCircle2,
  Archive,
  RotateCcw,
  Clock,
  Loader2,
  Bot,
  Copy,
  FolderPlus,
  ExternalLink,
} from 'lucide-react'
import type { FileActivityItem } from '@shumai/dtos'

interface FileActivityTimelineProps {
  fileId: string
  isPublic?: boolean
}

export function FileActivityTimeline({ fileId, isPublic = false }: FileActivityTimelineProps) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['files', fileId, 'activities'],
    queryFn: async () => {
      const res = await client.api.files[':fileId'].activities.$get({
        param: { fileId },
      })
      if (!res.ok) throw new Error('Failed to fetch activities')
      const json = await res.json()
      return (json as unknown as { activities: FileActivityItem[] }).activities
    },
    enabled: !!fileId && !isPublic,
    refetchInterval: 2000,
  })

  if (isLoading) {
    return (
      <div className="flex h-48 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <p className="text-xs">{m.loading?.() || 'Loading activity...'}</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center text-destructive gap-2">
        <p className="text-xs font-medium">Failed to load activity</p>
      </div>
    )
  }

  if (!data || data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground gap-3">
        <div className="rounded-full bg-muted/50 p-3">
          <Clock className="h-6 w-6 text-muted-foreground/60" />
        </div>
        <div className="space-y-1 max-w-[220px]">
          <p className="text-sm font-medium text-foreground">{m.no_activity_yet()}</p>
          <p className="text-xs text-muted-foreground">{m.activity_views_downloads_hint()}</p>
        </div>
      </div>
    )
  }

  const getActivityConfig = (action: string) => {
    switch (action) {
      case 'file_view':
        return {
          icon: Eye,
          color: 'text-cyan-500 bg-cyan-500/10 border-cyan-500/20',
          label: m.action_viewed_file(),
        }
      case 'file_download':
        return {
          icon: Download,
          color: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
          label: m.action_downloaded_file(),
        }
      case 'share_create':
      case 'share_update':
      case 'file_shared':
        return {
          icon: Share2,
          color: 'text-purple-500 bg-purple-500/10 border-purple-500/20',
          label: m.action_shared_file(),
        }
      case 'file_update':
      case 'folder_update':
        return {
          icon: Edit3,
          color: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
          label: m.action_updated_file(),
        }
      case 'version_stack_create':
      case 'version_stack_update':
        return {
          icon: Layers,
          color: 'text-blue-500 bg-blue-500/10 border-blue-500/20',
          label: m.action_version_added(),
        }
      case 'asset_reparent':
        return {
          icon: FolderInput,
          color: 'text-indigo-500 bg-indigo-500/10 border-indigo-500/20',
          label: m.action_moved_file(),
        }
      case 'asset_copy':
        return {
          icon: Copy,
          color: 'text-violet-500 bg-violet-500/10 border-violet-500/20',
          label: m.action_moved_file(),
        }
      case 'file_create':
        return {
          icon: UploadCloud,
          color: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
          label: m.action_uploaded_file(),
        }
      case 'folder_create':
        return {
          icon: FolderPlus,
          color: 'text-teal-500 bg-teal-500/10 border-teal-500/20',
          label: m.action_uploaded_file(),
        }
      case 'comment_create':
        return {
          icon: MessageSquare,
          color: 'text-sky-500 bg-sky-500/10 border-sky-500/20',
          label: m.action_comment_added(),
        }
      case 'comment_complete':
        return {
          icon: CheckCircle2,
          color: 'text-green-500 bg-green-500/10 border-green-500/20',
          label: m.action_comment_completed(),
        }
      case 'asset_archive':
        return {
          icon: Archive,
          color: 'text-zinc-400 bg-zinc-500/10 border-zinc-500/20',
          label: m.action_archived_file(),
        }
      case 'asset_restore_archive':
        return {
          icon: RotateCcw,
          color: 'text-blue-500 bg-blue-500/10 border-blue-500/20',
          label: m.action_restored_file(),
        }
      default:
        return {
          icon: Clock,
          color: 'text-muted-foreground bg-muted border-border',
          label: action.replace(/_/g, ' '),
        }
    }
  }

  return (
    <ScrollArea className="flex-1 min-h-0 [&>div>div]:block! p-3">
      <div className="relative pl-6 space-y-6 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-px before:bg-border/60">
        {data.map((item) => {
          const config = getActivityConfig(item.action)
          const Icon = config.icon
          const actorName = item.agent
            ? item.agent.name
            : item.user?.name || m.anonymous_visitor()
          const initials = (item.user?.name || 'U').slice(0, 2).toUpperCase()
          const timeFormatted = formatTimeAgo(item.createdAt)
          const fullTime = new Date(item.createdAt).toLocaleString()

          return (
            <div key={item.id} className="relative group">
              {/* Timeline Icon Node */}
              <div
                className={`absolute -left-6 top-0.5 flex h-5 w-5 items-center justify-center rounded-full border shadow-xs ${config.color}`}
              >
                <Icon className="h-2.5 w-2.5" />
              </div>

              {/* Activity Card */}
              <div className="flex items-start gap-2.5">
                {item.agent ? (
                  <div className="h-6 w-6 shrink-0 rounded-full bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
                    <Bot className="h-3.5 w-3.5" />
                  </div>
                ) : (
                  <Avatar className="h-6 w-6 shrink-0 border border-border/50">
                    {item.user?.image && <AvatarImage src={item.user.image} alt={actorName} />}
                    <AvatarFallback className="text-[10px] font-semibold bg-muted text-muted-foreground">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                )}

                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="text-xs text-foreground leading-snug">
                    <span className="font-semibold">{actorName}</span>{' '}
                    {item.shareLink ? (
                      <>
                        <span className="text-muted-foreground">
                          {['share_create', 'share_update', 'file_shared'].includes(item.action)
                            ? m.added_to_share_link()
                            : `${config.label} ${m.via_share_link()}`}
                        </span>{' '}
                        {item.shareLink.projectId ? (
                          <Link
                            to="/projects/$projectId/shares/$shareId"
                            params={{
                              projectId: item.shareLink.projectId,
                              shareId: item.shareLink.id,
                            }}
                            className="font-medium text-primary hover:underline inline-flex items-center gap-0.5 break-all"
                          >
                            <span>{item.shareLink.name}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 inline opacity-70" />
                          </Link>
                        ) : (
                          <a
                            href={`/share/${item.shareLink.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-primary hover:underline inline-flex items-center gap-0.5 break-all"
                          >
                            <span>{item.shareLink.name}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 inline opacity-70" />
                          </a>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">{config.label}</span>
                    )}
                  </div>
                  <div
                    title={fullTime}
                    className="text-[11px] text-muted-foreground/80 font-normal hover:text-foreground transition-colors"
                  >
                    {timeFormatted}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </ScrollArea>
  )
}
