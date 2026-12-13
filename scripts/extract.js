// osascript -l JavaScript extract.js info  <pdf>
// osascript -l JavaScript extract.js text  <pdf> <index>
// osascript -l JavaScript extract.js image <pdf> <index> <out.png>
// osascript -l JavaScript extract.js crop  <in.png> <out.png> <x> <y> <w> <h>   (fractions)
ObjC.import('PDFKit')
ObjC.import('AppKit')
const BOX = 1 // kPDFDisplayBoxCropBox
const PNG = 4
const ENDS = '.!?' + String.fromCharCode(0x3002, 0xff01, 0xff1f, 0x2026)
const CLOSERS = '"\')]' + String.fromCharCode(0x201d, 0x2019, 0x300d, 0x300f)
const ABBREVIATIONS = new Set(
  ('al fig figs eq eqs sec secs ref refs tab no nos vol pp p ch app dr mr mrs ms prof st vs cf ca approx resp ' +
    'e.g i.e w.r.t i.i.d a.k.a inc ltd dept jan feb mar apr jun jul aug sep sept oct nov dec').split(' '),
)

function savePng(rep, out) {
  if (!rep.representationUsingTypeProperties(PNG, $.NSDictionary.dictionary).writeToFileAtomically($(out), true)) {
    throw new Error('could not write the image')
  }
}

/** [start, end) of each sentence of one block's text. */
function sentences(text) {
  const found = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (!ENDS.includes(text[i])) continue
    let end = i + 1
    while (end < text.length && (ENDS + CLOSERS).includes(text[end])) end++
    const isWide = text.charCodeAt(i) > 0x2fff
    if (end < text.length && text[end] !== ' ' && !isWide) continue
    if (text[i] === '.' && end === i + 1 && end < text.length) {
      const word = text.slice(start, i).split(' ').pop().replace(/^[(\["']+/, '')
      const after = text.slice(end).trim()[0] || ''
      if (ABBREVIATIONS.has(word.toLowerCase()) || /^[A-Z]$/.test(word) || /^[a-z]$/.test(after)) continue
      if (/^[0-9.]+$/.test(word) && text.slice(start, i).trim() === word) continue // "3. Method"
    }
    found.push([start, end])
    start = end
    i = end - 1
  }
  if (text.slice(start).trim()) found.push([start, text.length])
  return found
}

const join = (a, b) => {
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1])
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y]
}

/**
 * Lines as they are seen. A PDF can hold a line in pieces, one per font, in any
 * order (Korean from a browser often is), so pieces are joined by where they are.
 */
function assemble(pieces, all) {
  const lines = []
  for (const p of pieces.sort((a, b) => a.r[0] - b.r[0])) {
    let best, least = Infinity
    for (const l of lines) {
      const e = l.pieces[l.pieces.length - 1].r
      const h = Math.max(e[3], p.r[3]), gap = p.r[0] - (e[0] + e[2])
      const off = Math.abs(e[1] + e[3] / 2 - p.r[1] - p.r[3] / 2)
      if (off < h * 0.3 && h / Math.min(e[3], p.r[3]) <= 1.25 && gap > -h * 0.3 && gap < h * 0.8 && Math.abs(gap) < least) {
        best = l
        least = Math.abs(gap)
      }
    }
    if (best) best.pieces.push(p)
    else lines.push({ pieces: [p] })
  }
  for (const l of lines) {
    l.text = ''
    l.at = [] // for each character of text, [piece, index on the page]
    l.pieces.forEach((p, n) => {
      const before = l.pieces[n - 1]
      if (before && (before.isSpaced || p.r[0] - (before.r[0] + before.r[2]) > p.r[3] * 0.12)) {
        l.text += ' '
        l.at.push(null)
      }
      for (let k = p.from; k < p.to; k++) {
        l.text += /\s/.test(all[k]) ? ' ' : all[k]
        l.at.push([n, k])
      }
    })
    l.r = l.pieces.map(p => p.r).reduce(join)
    // Its place in reading order is that of its longest piece: a stray one can be anywhere.
    l.order = l.pieces.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a)).from
  }
  lines.sort((a, b) => a.order - b.order)
  // Neighbours in one column read from the top, whatever order the PDF has.
  for (let i = 1; i < lines.length; i++) {
    for (let k = i; k > 0; k--) {
      const a = lines[k - 1].r, b = lines[k].r, up = a[1] - b[1]
      const shared = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])
      if (up < b[3] * 0.5 || up > b[3] * 6 || shared <= 0) break
      ;[lines[k - 1], lines[k]] = [lines[k], lines[k - 1]]
    }
  }
  return lines
}

/** Whether line b goes on with the paragraph that line a is in. Boxes in points. */
function goesOn(a, b, pitch) {
  const h = Math.max(a.r[3], b.r[3])
  if (h / Math.min(a.r[3], b.r[3]) > 1.25) return false
  const down = b.r[1] - a.r[1]
  if (Math.abs(down) < h * 0.5) return b.r[0] - (a.r[0] + a.r[2]) < h * 2
  if (down > 0) {
    // Where the next line's first word had room on this one, the break is meant: a heading, a list item.
    const word = (b.r[2] * b.text.split(' ')[0].length) / b.text.length
    if (a.r[0] + a.r[2] + word + h < b.r[0] + b.r[2]) return false
    return down <= (pitch ? pitch * 1.35 : h * 1.9)
  }
  if (b.r[0] < a.r[0] + a.r[2] - h) return false
  return !ENDS.includes(a.text[a.text.length - 1]) // the next column
}

function run(argv) {
  if (argv[0] === 'crop') {
    const whole = $.NSBitmapImageRep.imageRepWithData($.NSData.dataWithContentsOfFile($(argv[1])))
    const W = Number(whole.pixelsWide), H = Number(whole.pixelsHigh)
    const [x, y, w, h] = argv.slice(3).map(Number)
    const rect = $.CGRectMake(Math.floor(x * W), Math.floor(y * H), Math.max(1, Math.ceil(w * W)), Math.max(1, Math.ceil(h * H)))
    savePng($.NSBitmapImageRep.alloc.initWithCGImage($.CGImageCreateWithImageInRect(whole.CGImage, rect)), argv[2])
    return '{}'
  }

  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[1]))
  if (doc.isNil()) return JSON.stringify({ error: 'open' })
  if (doc.isLocked) return JSON.stringify({ error: 'locked' })
  const shape = page => {
    const b = page.boundsForBox(BOX)
    const turn = ((Number(page.rotation) % 360) + 360) % 360
    const w = b.size.width, h = b.size.height
    return { x: b.origin.x, y: b.origin.y, w, h, turn, width: turn % 180 ? h : w, height: turn % 180 ? w : h }
  }
  if (argv[0] === 'info') {
    const pages = []
    for (let i = 0; i < Number(doc.pageCount); i++) {
      const s = shape(doc.pageAtIndex(i))
      pages.push({ width: s.width, height: s.height })
    }
    return JSON.stringify({ pages })
  }

  const page = doc.pageAtIndex(Number(argv[2]))
  const s = shape(page)
  if (argv[0] === 'image') {
    const scale = Math.min(2.5, 3000 / Math.max(s.width, s.height))
    const image = page.thumbnailOfSizeForBox($.NSMakeSize(s.width * scale, s.height * scale), BOX)
    savePng($.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation), argv[3])
    return '{}'
  }

  /** A selection's box in points, from the top left of the page as shown. */
  const boxOf = selection => {
    const r = selection.boundsForPage(page)
    const x = r.origin.x - s.x, y = r.origin.y - s.y, w = r.size.width, h = r.size.height
    return s.turn === 90 ? [y, x, h, w]
      : s.turn === 180 ? [s.w - x - w, y, w, h]
      : s.turn === 270 ? [s.h - y - h, s.w - x - w, h, w]
      : [x, s.h - y - h, w, h]
  }
  const share = r => [r[0] / s.width, r[1] / s.height, r[2] / s.width, r[3] / s.height]

  const all = ObjC.unwrap(page.string) || ''
  /**
   * PDFKit gives pieces it took for one line the box of them all. Its boxes of
   * characters tell them apart; their index does not count line breaks.
   */
  const narrow = (r, from, to) => {
    if (s.turn) return r
    const shift = (all.slice(0, from).match(/[\r\n]/g) || []).length
    const first = page.characterBoundsAtIndex(from - shift), last = page.characterBoundsAtIndex(to - 1 - shift)
    const left = first.origin.x - s.x
    const wide = all.charCodeAt(to - 1) > 0x2fff ? r[3] * 0.8 : 0
    const right = last.origin.x - s.x + Math.max(last.size.width, wide)
    if (left < r[0] - 2 || right > r[0] + r[2] + 2 || right <= left) return r
    return [left, r[1], right - left, r[3]]
  }
  const pieces = new Map()
  const whole = page.selectionForRange($.NSMakeRange(0, all.length))
  if (all.length && !whole.isNil()) {
    const parts = whole.selectionsByLine
    for (let i = 0; i < Number(parts.count); i++) {
      const part = parts.objectAtIndex(i)
      const ranges = Number(part.numberOfTextRangesOnPage(page))
      for (let j = 0; j < ranges; j++) {
        const range = part.rangeAtIndexOnPage(j, page)
        const start = Number(range.location), end = start + Number(range.length)
        // A "line" with a line break in it is two pieces, apart on the page.
        const runs = [...all.slice(start, end).matchAll(/[^\r\n]+/g)]
        for (const run of runs) {
          let from = start + run.index, to = from + run[0].length
          const isSpaced = /\s$/.test(run[0])
          while (from < to && !all[from].trim()) from++
          while (to > from && !all[to - 1].trim()) to--
          if (from >= to || pieces.has(from)) continue
          const own = runs.length > 1 || ranges > 1 ? page.selectionForRange($.NSMakeRange(from, to - from)) : part
          let r = boxOf(own.isNil() ? part : own)
          if (runs.length > 1) r = narrow(r, from, to)
          if (r[2] > 0 && r[3] > 0) pieces.set(from, { from, to, r, isSpaced })
        }
      }
    }
  }
  const lines = assemble([...pieces.values()], all)

  const steps = lines.slice(1).map((l, i) => l.r[1] - lines[i].r[1]).filter(d => d > 1).sort((a, b) => a - b)
  const pitch = steps.length < 4 ? 0 : steps[Math.floor(steps.length / 2)]
  const blocks = []
  lines.forEach((l, i) => {
    if (i && goesOn(lines[i - 1], l, pitch)) blocks[blocks.length - 1].push(l)
    else blocks.push([l])
  })

  const found = []
  for (const block of blocks) {
    let text = ''
    const at = [] // for each character of text, [line, index in the line]
    block.forEach((l, n) => {
      if (n) {
        if (/[A-Za-z]-$/.test(text) && /^[a-z]/.test(l.text)) {
          text = text.slice(0, -1)
          at.pop()
        } else {
          text += ' '
          at.push(null)
        }
      }
      text += l.text
      l.at.forEach((_, k) => at.push([n, k]))
    })
    for (const [from, to] of sentences(text)) {
      const spans = new Map()
      for (let k = from; k < to; k++) {
        if (!at[k] || text[k] === ' ') continue
        const [n, index] = at[k]
        const span = spans.get(n)
        if (span) span[1] = index
        else spans.set(n, [index, index])
      }
      // No sentence is this long: a list or a table without full stops.
      if (spans.size > 12) {
        for (const n of spans.keys()) found.push({ text: block[n].text, boxes: [share(block[n].r)] })
        continue
      }
      const boxes = []
      for (const [n, [a, b]] of spans) {
        const l = block[n]
        if (a === 0 && b >= l.text.length - 2) {
          boxes.push(share(l.r))
          continue
        }
        const ends = new Map()
        for (const c of l.at.slice(a, b + 1)) {
          if (!c) continue
          if (ends.has(c[0])) ends.get(c[0])[1] = c[1]
          else ends.set(c[0], [c[1], c[1]])
        }
        const rects = []
        for (const [m, [from, to]] of ends) {
          const p = l.pieces[m]
          const part = page.selectionForRange($.NSMakeRange(from, to - from + 1))
          const r = (from === p.from && to === p.to - 1) || part.isNil() ? p.r : boxOf(part)
          if (r[2] > 0 && r[3] > 0) rects.push(r)
        }
        if (rects.length) boxes.push(share(rects.reduce(join)))
      }
      if (boxes.length) found.push({ text: text.slice(from, to).trim(), boxes })
    }
  }
  return JSON.stringify({ lines: lines.map(l => ({ text: l.text, box: share(l.r) })), sentences: found })
}
