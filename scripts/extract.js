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

/** Whether line b goes on with the paragraph that line a is in. Boxes in points. */
function goesOn(a, b, pitch) {
  const h = Math.max(a.r[3], b.r[3])
  if (h / Math.min(a.r[3], b.r[3]) > 1.25) return false
  const down = b.r[1] - a.r[1]
  if (Math.abs(down) < h * 0.5) return b.r[0] - (a.r[0] + a.r[2]) < h * 2
  if (down > 0) return down <= (pitch ? pitch * 1.35 : h * 1.9)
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
  const lines = []
  const whole = page.selectionForRange($.NSMakeRange(0, all.length))
  if (all.length && !whole.isNil()) {
    const parts = whole.selectionsByLine
    for (let i = 0; i < Number(parts.count); i++) {
      const part = parts.objectAtIndex(i)
      if (!Number(part.numberOfTextRangesOnPage(page))) continue
      const range = part.rangeAtIndexOnPage(0, page)
      let from = Number(range.location), to = from + Number(range.length)
      while (from < to && !all[from].trim()) from++
      while (to > from && !all[to - 1].trim()) to--
      const r = boxOf(part)
      if (from < to && r[2] > 0 && r[3] > 0) lines.push({ from, to, text: all.slice(from, to), r })
    }
  }
  lines.sort((a, b) => a.from - b.from)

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
    const at = [] // for each character of text, [line, index on the page]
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
      for (let k = l.from; k < l.to; k++) {
        text += /\s/.test(all[k]) ? ' ' : all[k]
        at.push([n, k])
      }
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
        const part = page.selectionForRange($.NSMakeRange(a, b - a + 1))
        const r = (a === l.from && b >= l.to - 2) || part.isNil() ? l.r : boxOf(part)
        if (r[2] > 0 && r[3] > 0) boxes.push(share(r))
      }
      if (boxes.length) found.push({ text: text.slice(from, to).trim(), boxes })
    }
  }
  return JSON.stringify({ lines: lines.map(l => ({ text: l.text, box: share(l.r) })), sentences: found })
}
