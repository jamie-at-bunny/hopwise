/**
 * Typings for player.js, the postMessage protocol Bunny Stream's embed
 * player speaks. Import it lazily on the client only: `await import('player.js')`.
 */
declare module 'player.js' {
  export class Player {
    constructor(element: HTMLIFrameElement | string)
    on(event: 'ready' | 'play' | 'pause' | 'ended' | 'seeked', cb: () => void): void
    on(event: 'timeupdate', cb: (data: { seconds: number; duration: number }) => void): void
    on(event: 'progress', cb: (data: { percent: number; seconds: number; duration: number }) => void): void
    on(event: 'error', cb: (data: { code: number; msg: string }) => void): void
    off(event: string, cb?: (...args: Array<unknown>) => void): void
    getCurrentTime(cb: (seconds: number) => void): void
    getDuration(cb: (seconds: number) => void): void
    getPaused(cb: (paused: boolean) => void): void
    setCurrentTime(seconds: number): void
    play(): void
    pause(): void
    mute(): void
    unmute(): void
    supports(kind: 'method' | 'event', name: string): boolean
  }
}
