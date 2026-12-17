/**
 * Lesson notes for the demo courses, keyed by `course-slug/Lesson title`.
 * Used by the seed (scripts/seed.ts). Each value is the block list of a
 * lesson notes document (see #/lib/lesson-content).
 */
import type { LessonBlock, LessonInline, LessonListItem } from '#/lib/lesson-content'

const text = (value: string): LessonInline => ({ type: 'text', text: value })
const bold = (value: string): LessonInline => ({ type: 'text', text: value, marks: [{ type: 'bold' }] })
const inlineCode = (value: string): LessonInline => ({ type: 'text', text: value, marks: [{ type: 'code' }] })

const h = (value: string): LessonBlock => ({ type: 'heading', attrs: { level: 2 }, content: [text(value)] })
const p = (...content: Array<string | LessonInline>): LessonBlock => ({
  type: 'paragraph',
  content: content.map((c) => (typeof c === 'string' ? text(c) : c)),
})
const item = (value: string): LessonListItem => ({ type: 'listItem', content: [p(value)] })
const ul = (...items: string[]): LessonBlock => ({ type: 'bulletList', content: items.map(item) })
const ol = (...items: string[]): LessonBlock => ({ type: 'orderedList', attrs: { start: 1 }, content: items.map(item) })
const code = (value: string): LessonBlock => ({ type: 'codeBlock', content: [{ type: 'text', text: value }] })
const quote = (value: string): LessonBlock => ({ type: 'blockquote', content: [p(value)] })

const NOTES: Record<string, LessonBlock[]> = {
  'video-with-bunny-stream/What Bunny Stream does': [
    p(
      'Bunny Stream takes a video file and gives you back something every browser can play: encoded renditions, a player, thumbnails and a CDN in front of all of it. This lesson is the map for the rest of the course.',
    ),
    h('The moving parts'),
    ul(
      'A library holds your videos and their settings: resolutions, player colours, security.',
      'Encoding turns each upload into HLS renditions at the resolutions you picked.',
      'The player is an embeddable iframe, so you do not have to build one.',
      'A pull zone serves the segments and thumbnails from the edge, close to your viewers.',
    ),
    h('Where your app comes in'),
    p(
      'Stream stores and serves the video. Your app decides who may watch it. Everything in this course is about that line: your database knows the lesson and the student, Stream knows the bytes.',
    ),
    quote('Keep the video id in your own database. Everything else about a video can be fetched from Stream.'),
  ],
  'video-with-bunny-stream/Your first video library': [
    p('Create a library from the dashboard or the CLI. Either way you end up with a library id and an API key.'),
    code('bunny stream libraries create my-course --no-add-videos'),
    h('Settings worth changing now'),
    ul(
      'Resolutions: 360p, 720p and 1080p cover most screens. Fewer renditions means faster encoding and less storage.',
      'Embed token authentication: turn it on before you put a paid video anywhere public.',
      'Webhook URL: point it at your app so it hears when a video is ready.',
    ),
    h('Keys'),
    p(
      'The library API key can create and delete videos, so it only ever lives on your server. The ',
      bold('read-only key'),
      ' is enough to verify webhook signatures.',
    ),
    p('The settings sheet attached to this lesson lists each one with the value used in this course.'),
  ],
  'video-with-bunny-stream/Uploading from the dashboard and the CLI': [
    p(
      'Before writing any upload code, put a few videos in the library by hand. It is the quickest way to see encoding and the player working.',
    ),
    code('bunny stream videos upload ./intro.mp4 --title "Introduction"'),
    p(
      'The command creates the video, sends the file and returns while encoding carries on. Run ',
      inlineCode('bunny stream videos list'),
      ' to watch the status move from processing to finished.',
    ),
    h('Two steps under the hood'),
    ol('Create the video, which returns its guid.', 'Send the bytes to that guid.'),
    p('Your app will do the same two steps, with the browser sending the bytes instead of your server.'),
  ],
  'video-with-bunny-stream/Direct uploads with TUS': [
    p(
      'Sending large files through your own server is slow and expensive. With TUS the browser uploads straight to Stream, and your server only signs the request.',
    ),
    h('What the server signs'),
    p('The server creates the video, then hands the browser a short-lived signature:'),
    code(
      [
        'const expires = Math.floor(Date.now() / 1000) + 3600',
        'const signature = sha256(libraryId + apiKey + expires + videoId)',
      ].join('\n'),
    ),
    p(
      'The browser sends that signature with the upload. The API key never leaves the server, and the signature only works for that one video until it expires.',
    ),
    h('Why TUS'),
    ul(
      'Uploads resume after a dropped connection instead of starting again.',
      'Progress events give you an honest progress bar.',
      'Large files never touch your app server.',
    ),
  ],
  'typescript-for-javascript-developers/Why TypeScript': [
    p(
      'TypeScript is JavaScript with types you can add as you go. It catches mistakes while you type, before they reach a browser.',
    ),
    code(
      [
        'function total(prices: number[]): number {',
        '  return prices.reduce((sum, price) => sum + price, 0)',
        '}',
        '',
        "total(['9.99', '4.50'])",
        "// Type 'string' is not assignable to type 'number'.",
      ].join('\n'),
    ),
    h('What you get'),
    ul(
      'Errors in your editor instead of in production.',
      'Autocomplete that knows the shape of your data.',
      'Refactors you can trust: rename a field and every use updates or fails to compile.',
    ),
    p('The attached tsconfig.json is the one used throughout the course.'),
  ],
  'typescript-for-javascript-developers/Setting up a project': [
    p('Add TypeScript to a project and check it without changing how the project builds.'),
    code('npm install --save-dev typescript\nnpx tsc --init'),
    p(
      'Turn on ',
      inlineCode('strict'),
      ' from day one. It is far easier to start strict than to switch it on later, and the course assumes it.',
    ),
    code('npx tsc --noEmit'),
    p(
      'Run that in CI as well. ',
      inlineCode('--noEmit'),
      ' only type-checks, so your bundler stays in charge of the build.',
    ),
  ],
  'full-stack-apps-on-magic-containers/How Magic Containers work': [
    p(
      'Magic Containers runs your Docker image on bunny.net and puts the CDN in front of it. You bring a container, pick the regions, and get a URL.',
    ),
    h('The pieces'),
    ul(
      'An app is one or more containers deployed together.',
      'An endpoint exposes a container port, through the CDN or over anycast.',
      'Probes tell the platform when a container is ready for traffic.',
      'Environment variables carry config and secrets into the container.',
    ),
    h('Config in the repo'),
    p('A ', inlineCode('bunny.jsonc'), ' file describes the app, so the CLI and the dashboard deploy the same thing:'),
    code('bunny apps deploy\nbunny apps env push .env.production'),
    p('The deploy checklist attached to this lesson covers everything to check before the first deploy.'),
  ],
}

/** The notes for a demo lesson as a stored `lessons.content` string, or null. */
export function demoNotes(courseSlug: string, lessonTitle: string): string | null {
  const blocks = NOTES[`${courseSlug}/${lessonTitle}`]

  return blocks ? JSON.stringify({ type: 'doc', content: blocks }) : null
}

export const DEMO_NOTE_KEYS = Object.keys(NOTES)
