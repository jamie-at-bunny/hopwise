import { Clapperboard, Loader, VideoOff } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from 'cn'
import type { PlayerSource } from '#/server/storefront/types'

interface PlaybackHandlers {
  /** Throttled position report (about every 10s of playback), plus pause and page hide. */
  onProgress?: (seconds: number, duration: number) => void
  onEnded?: () => void
}

const PROGRESS_EVERY_SECONDS = 10

export function StreamPlayer({
  src,
  title,
  autoplay = false,
  onProgress,
  onEnded,
}: { src: string; title: string; autoplay?: boolean } & PlaybackHandlers) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const handlers = useRef({ onProgress, onEnded })
  handlers.current = { onProgress, onEnded }

  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe) return
    let cancelled = false
    // Latest position seen, and the last one reported.
    const state = { seconds: 0, duration: 0, reported: -1 }
    const flush = () => {
      if (state.duration <= 0 || state.seconds === state.reported) return
      state.reported = state.seconds
      handlers.current.onProgress?.(state.seconds, state.duration)
    }
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }

    // player.js touches `window` at import and must exist before the iframe
    // loads, so the iframe gets its src only once the Player is created.
    void import('player.js').then((mod) => {
      if (cancelled) return
      // CommonJS package: the class is on the namespace or on its default.
      const Player = mod.Player ?? mod.default.Player
      const url = new URL(src)
      if (autoplay) url.searchParams.set('autoplay', 'true')
      iframe.src = url.toString()
      const player = new Player(iframe)
      player.on('ready', () => {
        player.on('timeupdate', ({ seconds, duration }) => {
          state.seconds = Math.floor(seconds)
          state.duration = Math.floor(duration)
          if (Math.abs(state.seconds - state.reported) >= PROGRESS_EVERY_SECONDS) flush()
        })
        player.on('pause', flush)
        player.on('ended', () => {
          state.seconds = state.duration
          flush()
          handlers.current.onEnded?.()
        })
      })
    })
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      cancelled = true
      flush()
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [src, autoplay])

  return (
    <iframe
      ref={iframeRef}
      title={title}
      className="absolute inset-0 size-full border-0"
      allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
      referrerPolicy="strict-origin-when-cross-origin"
    />
  )
}

export function VideoFrame({
  className,
  children,
  fluid = false,
}: {
  className?: string
  children: ReactNode
  /** Let a message grow taller than 16:9 on narrow screens. */
  fluid?: boolean
}) {
  return (
    <div
      className={cn(
        'relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-[#0E0F12] text-white',
        fluid && 'max-sm:aspect-auto max-sm:min-h-[220px] max-sm:py-8',
        className,
      )}
    >
      {children}
    </div>
  )
}

function FrameMessage({ icon, title, body }: { icon: ReactNode; title: string; body?: string }) {
  return (
    <div className="flex max-w-[420px] flex-col items-center gap-3 px-6 text-center">
      <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-white/12">
        {icon}
      </span>
      <p className="m-0 font-display text-lg font-semibold sm:text-xl">{title}</p>
      {body ? <p className="m-0 text-[15px] leading-normal text-night-soft">{body}</p> : null}
    </div>
  )
}

/** Plays a Stream embed; every other source shows a message in the same 16:9 frame. */
export function PlayerFrame({
  source,
  title,
  ...handlers
}: { source: PlayerSource; title: string } & PlaybackHandlers) {
  return (
    <VideoFrame fluid={source.kind !== 'embed'}>
      {source.kind === 'embed' ? (
        <StreamPlayer src={source.url} title={title} {...handlers} />
      ) : source.kind === 'processing' ? (
        <FrameMessage
          icon={<Loader className="size-6" />}
          title="This lesson's video is still processing."
          body="It will be ready to watch in a few minutes."
        />
      ) : source.kind === 'missing' ? (
        <FrameMessage
          icon={<VideoOff className="size-6" />}
          title="This lesson has no video yet."
          body="Check back soon."
        />
      ) : (
        <FrameMessage
          icon={<Clapperboard className="size-6" />}
          title="Video playback is not set up here"
          body="This site cannot play the video yet. Everything else on this page works, including marking the lesson complete."
        />
      )}
    </VideoFrame>
  )
}
