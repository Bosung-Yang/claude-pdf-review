# PDF Review for Claude Code

[한국어](README.ko.md)

Open a PDF in a viewer, comment on its sentences and figures, and send the comments to Claude in one go.

![The viewer, with a comment on a sentence and one being written on a figure](docs/screenshot.jpg)

- **Click a sentence** to comment on it. Sentences are joined across line breaks, hyphenation and columns.
- **Drag over a figure or table** to comment on that region. Claude gets it as an image file.
- **Send** the comments to the chat with their page and quoted text. They are marked as sent only once they arrive.
- **Recompile the PDF** and the viewer shows the new version, moving each comment to its sentence. Comments it cannot place stay in the list.
- **Add a note to all comments**, such as "These are my comments on sections 2 to 4.", in the box above Send.
- **Clear sent comments** all at once, or one by one with ×. Unsent comments stay.

This is an unofficial community plugin, not made by Anthropic.

## Requirements

- macOS (it uses the built-in PDFKit)
- `/usr/bin/python3`, from the Xcode Command Line Tools (`xcode-select --install`)
- **Claude Code 2.1.335 or later.** Tested with 2.1.335 and 2.1.339; it does not load in 2.1.195. It uses plugin hooks modules, an early-access feature that may change between releases.

## Install

Check your version first, and update if it is older than 2.1.335:

```bash
claude --version
```

```bash
claude update
```

In a Claude Code terminal session:

```text
/plugin install pdf-review --marketplace Bosung-Yang/claude-pdf-review
```

Answer `y` to add the marketplace, then choose a scope. Or from a shell:

```bash
claude plugin install pdf-review --marketplace Bosung-Yang/claude-pdf-review
```

In the desktop app, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `Bosung-Yang/claude-pdf-review`, then **Add plugin**.

If you see `unknown option '--marketplace'`, or the plugin shows `failed to load`, your Claude Code is too old: run `claude update` and install again.

## Use

```text
/pdf-review ~/Downloads/paper.pdf
```

In the desktop app, Claude then opens the viewer in the browser pane. Elsewhere, open the printed address in your browser.

The viewer runs as long as the session does. Your comments are kept.

The desktop app may close the browser pane after about 30 minutes without activity in the session, for example while the screen is off. To go back to the last PDF, run the command without a file:

```text
/pdf-review
```

### Language

English is the default. Korean is also available: pick it at the top right of the viewer, or run

```text
/pdf-review --lang ko
```

The choice is kept across sessions, and also sets the language of the messages sent to Claude. `--lang en` switches back.

## Privacy

- The PDF is read and drawn on your Mac. The viewer's server listens on `127.0.0.1` only, at an address with a random token.
- What you send goes to Claude like any chat message: the file's path, your comments and the quoted text. Claude may also open the images and the PDF.
- Comments and cropped images are stored in `~/.claude/pdf-review`. The PDF itself is never changed. Images of deleted sent comments are removed when you open that PDF a day or more later. Delete that folder to remove everything.

## Limits

- A sentence that runs onto the next page is selected one page at a time.
- Tables and text with many formulas may be split in odd places.
- Scanned PDFs have no sentences to click; drag over a region instead.
- Password-protected PDFs do not open.
- After a PDF changes, a comment on a region keeps its place only if its page looks exactly the same.

## Develop

```bash
claude --plugin-dir .
claude plugin validate .
claude plugin test .
```

`hooks/` is the plugin, `scripts/server.py` the local server, `scripts/extract.js` the PDFKit part, and `viewer/index.html` the page. Text for both languages is in `hooks/text.ts` and at the top of the viewer's script.

## Changelog

### 0.6.0 (2026-12-16)

- A note written above Send goes with all the comments of that send. It comes back if they are not delivered.

### 0.5.2 (2026-12-14)

- Fixed: in PDFs that store a line in pieces, as many Korean ones do, single characters were selected instead of sentences. Lines are now put together by their position on the page.
- Headings and list items are separated from the text after them.

### 0.5.1 (2026-12-08)

- `/pdf-review` without a file reopens the last PDF.
- Opening a PDF again goes back to its running viewer instead of starting another one.

### 0.5.0 (2026-12-08)

- Sent comments can be cleared, all at once or one by one.

### 0.4.0 (2026-12-08)

- First public release.

## License

[MIT](LICENSE)
