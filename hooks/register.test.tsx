import { expect, mock, test } from 'claude-code/testing'

const EXPECTED = {
  en: ['Page 2\n> three\n\nComment: 왜?', 'Page 1, selected region (left 10%, top 20%, width 30%, height 40%)\nImage: /c.png\nComment: 그림'],
  ko: ['2페이지\n> three\n\n코멘트: 왜?', '1페이지 선택 영역 (왼쪽 10%, 위 20%, 너비 30%, 높이 40%)\n이미지: /c.png\n코멘트: 그림'],
} as const

for (const language of ['en', 'ko'] as const) for (const isDropped of [false, true]) test(`comments reach the chat, and the viewer hears so (${language}, dropped: ${isDropped})`, async ($, on) => {
  mock.store(on)
  const acks: unknown[] = []
  on('http.fetch', (_, e) => {
    acks.push([e.url, JSON.parse(String(e.init?.body))])
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
  })
  const sent: string[] = []
  const clock = mock.clock(on)
  let argv: readonly string[] = []
  on('command.register', () => ({ value: { command: 'pdf-review' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return isDropped ? { drop: 'no' } : { text: e.text }
  })
  on('process.spawn', async function* (_, e) {
    argv = e.argv
    const out =
      JSON.stringify({ url: 'http://127.0.0.1:1/t/', pages: 2, path: '/a b.pdf' }) + '\n' +
      JSON.stringify({ path: '/a b.pdf', batch: 'b1', common: '2장 리뷰', send: [
        { page: 1, kind: 'text', boxes: [[0, 0, 1, 1]], quote: 'three', text: '왜?' },
        { page: 0, kind: 'region', boxes: [[0.1, 0.2, 0.3, 0.4]], quote: '', text: '그림', image: '/c.png' },
      ] }) + '\n'
    yield { stream: 'stdout' as const, text: out.slice(0, 20) }
    yield { stream: 'stdout' as const, text: out.slice(20) }
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // English is the default: only Korean is picked.
  if (language === 'ko') await $.command.run({ command: 'pdf-review', args: '--lang ko' } as never)
  const ran = await $.command.run({ command: 'pdf-review', args: '/a\\ b.pdf' } as never)
  expect(ran.text?.includes('http://127.0.0.1:1/t/')).toBe(true)
  expect(argv[2]).toBe('/a b.pdf')
  expect(argv[3]).toBe(language)
  await clock.advance(1000)
  expect(toasts.length > 0).toBe(isDropped)
  expect(JSON.stringify(acks)).toBe(JSON.stringify([['http://127.0.0.1:1/t/ack', { batch: 'b1', error: isDropped ? 'no' : '' }]]))
  expect(sent.some(s => s.includes('http://127.0.0.1:1/t/'))).toBe(true)
  const all = sent.join('\n')
  for (const part of EXPECTED[language]) expect(all.includes(part)).toBe(true)
  expect(all.includes(`${language === 'en' ? 'Note on all comments' : '전체 코멘트에 대한 메모'}: 2장 리뷰`)).toBe(true)
})

test('without a file, the last PDF opens again: in its viewer while that runs, else in a new one', async ($, on) => {
  mock.store(on)
  mock.clock(on)
  let isRunning = true
  const spawned: string[] = []
  on('http.fetch', () => {
    if (!isRunning) throw new Error('refused')
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
  })
  on('command.register', () => ({ value: { command: 'pdf-review' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.spawn', async function* (_, e) {
    spawned.push(e.argv[2] ?? '')
    yield { stream: 'stdout' as const, text: JSON.stringify({ url: `http://127.0.0.1:${spawned.length}/t/`, pages: 2, path: '/home/a.pdf' }) + '\n' }
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const run = async (args: string) => (await $.command.run({ command: 'pdf-review', args } as never)).text ?? ''
  expect((await run('')).startsWith('Usage')).toBe(true)
  expect((await run('~/a.pdf')).includes(':1/t/')).toBe(true)
  expect((await run('')).includes(':1/t/')).toBe(true)
  expect((await run('~/a.pdf')).includes(':1/t/')).toBe(true)
  isRunning = false
  expect((await run('')).includes(':2/t/')).toBe(true)
  expect(JSON.stringify(spawned)).toBe(JSON.stringify(['~/a.pdf', '/home/a.pdf']))
})
