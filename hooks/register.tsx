import type { EngineInterface, Register } from 'claude-code'

import { isLanguage, TEXT } from './text'
import type { Language } from './text'

type Comment = {
  page: number
  kind: 'text' | 'region'
  boxes: number[][]
  quote: string
  text: string
  /** The selected region as an image file. */
  image?: string
  /** Written on an earlier version of the PDF, and not found in this one. */
  isLost?: boolean
}
type Message = {
  error?: string
  url?: string
  pages?: number
  path?: string
  send?: Comment[]
  /** Written once for the whole batch. */
  common?: string
  batch?: string
  /** Picked in the viewer. */
  language?: string
}

/** A path as typed or dragged in: quoted, or with backslash-escaped spaces. */
const cleanPath = (args: string) => {
  const typed = args.trim()
  const quoted = /^(["'])(.*)\1$/.exec(typed)

  return quoted ? (quoted[2] ?? '') : typed.replace(/\\(.)/g, '$1')
}

const where = (c: Comment, language: Language) => {
  const say = TEXT[language]
  const page = `${say.page(c.page + 1)}${c.isLost ? say.lost : ''}`
  if (c.kind === 'text') return page
  const [x = 0, y = 0, w = 0, h = 0] = (c.boxes[0] ?? []).map(n => Math.round(n * 100))

  return `${page}${say.region(x, y, w, h)}`
}

const compose = (path: string, comments: readonly Comment[], language: Language, common = '') => {
  const say = TEXT[language]

  return [
    say.intro(comments.length),
    `${say.file}: ${path}`,
    ...(common ? [`${say.common}: ${common}`] : []),
    say.note,
    ...(comments.some(c => c.image) ? [say.lookAtImages] : []),
    ...comments.map((c, i) => {
      const image = c.image ? `\n${say.image}: ${c.image}` : ''
      const quote = c.quote ? `\n${c.quote.replace(/^/gm, '> ')}\n` : ''

      return `\n${i + 1}. ${where(c, language)}${image}${quote}\n${say.comment}: ${c.text}`
    }),
  ].join('\n')
}

/** English until the person picks another; kept across sessions. */
const languageOf = async ($: EngineInterface): Promise<Language> => {
  const kept = await $.store.get('language')

  return isLanguage(kept) ? kept : 'en'
}

/** Resolves why the prompt did not enter the chat, or '' once it has. */
const submit = async ($: EngineInterface, text: string, language: Language) => {
  let error = ''
  try {
    const sent = await $.prompt.submit({ text, asUser: true })
    if (sent.drop !== undefined) error = sent.drop || TEXT[language].refused
  } catch (thrown) {
    error = String(thrown)
  }
  if (error) $.ui.toast(TEXT[language].notSent(error))

  return error
}

/** On a timer: a submit made while the command still runs is refused. */
const later = (
  $: EngineInterface,
  text: string,
  language: Language,
  done?: (error: string) => Promise<unknown>,
) => {
  $.clock.after(300, () => {
    void submit($, text, language)
      .then(error => done?.(error))
      .catch(error => $.ui.toast(TEXT[language].noAck(String(error))))
  })
}

/** Starts a viewer, which lives as long as this module; resolves once it is up. */
const start = ($: EngineInterface, path: string, first: Language) =>
  new Promise<Message>(resolve => {
    void (async () => {
      let language = first
      let rest = ''
      let url = ''
      let stderr = ''
      try {
        const argv = ['/usr/bin/python3', `${$.plugin.root}/scripts/server.py`, path, language]
        for await (const { stream, text } of $.process.spawn({ argv })) {
          if (stream === 'stderr') {
            stderr = (stderr + text).slice(-2000)
            continue
          }
          const lines = (rest + text).split('\n')
          rest = lines.pop() ?? ''
          for (const line of lines) {
            const message = JSON.parse(line) as Message
            const { send, batch } = message
            if (isLanguage(message.language)) {
              language = message.language
              await $.store.set('language', language)
            } else if (send) {
              // The viewer says "sent" only once it hears this.
              later($, compose(message.path ?? path, send, language, message.common), language, error =>
                $.http.fetch(`${url}ack`, { method: 'POST', body: JSON.stringify({ batch, error }) }),
              )
            } else {
              url = message.url ?? ''
              resolve(message)
            }
          }
        }
        resolve({ error: stderr || TEXT[language].ended })
      } catch (error) {
        resolve({ error: String(error) })
      }
    })()
  })

/** Whether a viewer still answers; it takes up the language as it does. */
const isUp = async ($: EngineInterface, url: string, language: Language) => {
  try {
    const body = JSON.stringify({ language })

    return (await $.http.fetch(`${url}language`, { method: 'POST', body })).ok
  } catch {
    return false
  }
}

export const register: Register = on => {
  // The app closes the browser pane of an idle session while the viewer runs on:
  // opening the same file again goes back to that viewer.
  const viewers = new Map<string, Message>()

  // A prompt cannot be submitted through a command hook's own `$`, which holds
  // the turn; viewers and their prompts go through the session's.
  let session:
    | {
        open: (path: string, language: Language) => Promise<Message>
        ask: (text: string, language: Language) => void
      }
    | undefined

  on('session.start', async ($, e, next) => {
    session = {
      open: (path, language) => start($, path, language),
      ask: (text, language) => later($, text, language),
    }
    const say = TEXT[await languageOf($)]
    await $.command.register({ name: 'pdf-review', description: say.description, argumentHint: say.hint })

    return next(e)
  })

  on('command.run', { command: 'pdf-review' }, async ($, e) => {
    const picked = /^--lang(?:\s+(\S+))?$/.exec(e.args.trim())
    if (picked) {
      const value = picked[1]
      if (!isLanguage(value)) return { text: TEXT[await languageOf($)].usage }
      await $.store.set('language', value)

      return { text: TEXT[value].languageSet }
    }

    const language = await languageOf($)
    const say = TEXT[language]
    const last = await $.store.get('last')
    const path = cleanPath(e.args) || (typeof last === 'string' ? last : '')
    if (path === '') return { text: say.usage }
    if (!session) return { text: say.notReady }
    const host = session

    const running = viewers.get(path)
    const opened =
      running?.url && (await isUp($, running.url, language)) ? running : await host.open(path, language)
    if (!opened.url) {
      const error = opened.error ?? ''

      return { text: say.openFailed(say.errors[error] ?? error) }
    }
    const full = opened.path ?? path
    viewers.set(path, opened).set(full, opened)
    await $.store.set('last', full)
    // A mod cannot open the app's browser pane itself; Claude can.
    host.ask(say.show(opened.url), language)

    return { text: say.ready(opened.pages ?? 0, opened.url) }
  })
}
