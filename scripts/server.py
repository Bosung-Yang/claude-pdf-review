"""Local PDF viewer. Prints one JSON line when ready and one per sent batch."""
import hashlib, json, os, secrets, shutil, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEEP = os.path.expanduser("~/.claude/pdf-review")
TOKEN = secrets.token_urlsafe(16)
OUT = threading.Lock()
WORK = threading.Semaphore(3)


def say(value):
    with OUT:
        print(json.dumps(value), flush=True)


def extract(*args):
    with WORK:
        ran = subprocess.run(
            ["/usr/bin/osascript", "-l", "JavaScript", os.path.join(ROOT, "scripts/extract.js"), *map(str, args)],
            capture_output=True, text=True, timeout=120)
    if ran.returncode:
        raise RuntimeError(ran.stderr.strip())
    value = json.loads(ran.stdout)
    if "error" in value:
        raise RuntimeError(value["error"])
    return value


def digest(data):
    return hashlib.sha256(data).hexdigest()[:24]


def squeeze(text):
    """Text without what a new line break changes: spaces and hyphens."""
    return "".join(c for c in text if not c.isspace() and c not in "-­‐")


class Version:
    """One state of the file, copied, so a recompile cannot change it under us."""

    def __init__(self, pdf, folder):
        with open(pdf, "rb") as f:
            data = f.read()
        self.hash = digest(data)
        self.base = os.path.join(folder, self.hash)
        self.pdf = self.base + ".pdf"
        with open(self.pdf, "wb") as f:
            f.write(data)
        self.pages = extract("info", self.pdf)["pages"]
        self.locks = [threading.Lock() for _ in self.pages]
        self.texts, self.images = {}, {}

    def text(self, i):
        with self.locks[i]:
            if i not in self.texts:
                self.texts[i] = extract("text", self.pdf, i)
            return self.texts[i]

    def image(self, i):
        """The page's picture, and a digest that says whether it looks the same."""
        with self.locks[i]:
            if i not in self.images:
                png = f"{self.base}-{i}.png"
                extract("image", self.pdf, i, png)
                with open(png, "rb") as f:
                    self.images[i] = (png, digest(f.read()))
            return self.images[i]


class Review:
    def __init__(self, pdf, folder, language):
        self.pdf, self.folder, self.language = pdf, folder, language
        self.lock = threading.RLock()
        self.seen = self.stamp()
        self.now = Version(pdf, folder)
        self.versions = {self.now.hash: self.now}
        key = digest(pdf.encode())
        self.saved = os.path.join(KEEP, key + ".json")
        self.crops = os.path.join(KEEP, key)
        os.makedirs(KEEP, mode=0o700, exist_ok=True)
        try:
            with open(self.saved, encoding="utf-8") as f:
                self.comments = [self.upgrade(c) for c in json.load(f)]
        except FileNotFoundError:
            self.comments = []
        except ValueError:
            shutil.copy(self.saved, self.saved + ".broken")
            self.comments = []
        self.error = ""
        self.common = ""  # the message of a batch that did not arrive
        self.sweep()

    def upgrade(self, c):
        if "boxes" not in c:  # 0.2 kept one line or region, and no version
            c = {"id": secrets.token_hex(8), "page": c["page"], "boxes": [c["box"]],
                 "kind": "region" if c.get("line") is None else "text",
                 "quote": c["quote"], "text": c["text"], "state": "sent" if c.get("sent") else "draft", "hash": ""}
        if c["state"] == "sending":  # whether it arrived is not known
            c["state"] = "draft"
        return c

    def sweep(self):
        """Removes day-old pictures whose comments are gone."""
        used = {c.get("image") for c in self.comments}
        for name in os.listdir(self.crops) if os.path.isdir(self.crops) else []:
            path = os.path.join(self.crops, name)
            if path not in used and time.time() - os.path.getmtime(path) > 86400:
                os.remove(path)

    def stamp(self):
        try:
            s = os.stat(self.pdf)
            return (s.st_mtime_ns, s.st_size, s.st_ino)
        except OSError:
            return None

    def store(self):
        with open(self.saved + ".tmp", "w", encoding="utf-8") as f:
            json.dump(self.comments, f, ensure_ascii=False)
        os.replace(self.saved + ".tmp", self.saved)

    def view(self):
        with self.lock:
            out = [dict(c, place="here" if c["hash"] == self.now.hash
                        else "lost" if c.get("lost") == self.now.hash else "finding") for c in self.comments]
            return {"hash": self.now.hash, "comments": out, "error": self.error, "common": self.common}

    def put(self, value):
        text = str(value["text"]).strip()
        if not text:
            raise ValueError("empty")
        with self.lock:
            for c in self.comments:
                if c["id"] == value.get("id"):
                    if c["text"] != text:
                        c.update(text=text, state="draft", batch=None)
                    return self.store()
            if value.get("id"):
                raise ValueError("deleted")
        version = self.versions[value["hash"]]
        page = int(value["page"])
        boxes = [[min(1.0, max(0.0, float(n))) for n in box] for box in value["boxes"]]
        c = {"id": secrets.token_hex(8), "page": page, "boxes": boxes, "quote": str(value["quote"]), "text": text,
             "kind": "region" if value["kind"] == "region" else "text", "state": "draft", "hash": version.hash}
        if c["kind"] == "region":
            png, c["look"] = version.image(page)
            os.makedirs(self.crops, mode=0o700, exist_ok=True)
            c["image"] = os.path.join(self.crops, c["id"] + ".png")
            extract("crop", png, c["image"], *boxes[0])
        with self.lock:
            self.comments.append(c)
            self.store()

    def delete(self, value):
        with self.lock:
            for c in [c for c in self.comments if c["id"] == value["id"]]:
                self.comments.remove(c)
                self.store()
                # Claude may still have to open a sent picture: sweep() removes it later.
                if c["state"] == "draft" and c.get("image") and os.path.exists(c["image"]):
                    os.remove(c["image"])

    def clear(self, value):
        with self.lock:
            self.comments = [c for c in self.comments if c["state"] != "sent" or c["id"] not in value["ids"]]
            self.store()

    def send(self, value):
        with self.lock:
            out = [c for c in self.comments if c["state"] == "draft"]
            if not out:
                return
            batch = secrets.token_hex(8)
            for c in out:
                c.update(state="sending", batch=batch)
            self.error, self.common = "", ""
            self.sent = str(value.get("common", "")).strip()
            self.store()
            out.sort(key=lambda c: (c["page"], c["boxes"][0][1]))
            say({"batch": batch, "path": self.pdf, "common": self.sent,
                 "send": [dict(c, isLost=c["hash"] != self.now.hash) for c in out]})

    def speak(self, value):
        if value["language"] not in ("en", "ko"):
            raise ValueError("language")
        self.language = value["language"]
        say({"language": self.language})

    def ack(self, value):
        """The plugin's word on whether a batch entered the chat."""
        with self.lock:
            for c in self.comments:
                if c.get("batch") == value["batch"] and c["state"] == "sending":
                    c.update(state="draft" if value["error"] else "sent", batch=None)
            self.error = value["error"]
            if value["error"]:
                self.common = self.common or getattr(self, "sent", "")
            self.store()

    def find(self, c, version):
        """Where a comment of another version is in this one, or None."""
        page = c["page"]
        if c["kind"] == "region":
            if page < len(version.pages) and c.get("look") == version.image(page)[1]:
                return page, c["boxes"]
            return None
        quote = squeeze(c["quote"])
        part = None
        for i in sorted(range(len(version.pages)), key=lambda i: abs(i - page)):
            near = sorted(version.text(i)["sentences"], key=lambda s: abs(s["boxes"][0][1] - c["boxes"][0][1]))
            for s in near:
                text = squeeze(s["text"])
                if text == quote:
                    return i, s["boxes"]
                if part is None and len(quote) >= 12 and quote in text:
                    part = (i, s["boxes"])
        return part

    def follow(self):
        """Takes up a changed file, then looks for the comments in it."""
        stamp = self.stamp()
        if stamp and stamp != self.seen:
            time.sleep(1)
            if self.stamp() != stamp:  # still being written
                return
            try:
                version = Version(self.pdf, self.folder)
            except Exception:  # half a file: looked at again next time
                return
            with self.lock:
                self.seen = stamp
                self.now = self.versions.setdefault(version.hash, version)
        version = self.now
        with self.lock:
            todo = [dict(c) for c in self.comments if version.hash not in (c["hash"], c.get("lost"))]
        for old in todo:
            found = self.find(old, version)
            with self.lock:
                for c in self.comments:
                    if c["id"] == old["id"]:
                        if found:
                            c.update(page=found[0], boxes=found[1], hash=version.hash)
                            c.pop("lost", None)
                        else:
                            c["lost"] = version.hash
                        self.store()


def main():
    pdf = os.path.abspath(os.path.expanduser(sys.argv[1]))
    if not os.path.isfile(pdf):
        return say({"error": "missing"})
    cache = tempfile.TemporaryDirectory(prefix="pdf-review-")
    try:
        review = Review(pdf, cache.name, sys.argv[2] if len(sys.argv) > 2 else "en")
    except Exception as error:
        return say({"error": str(error)})

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, body, kind="application/json", status=200):
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(body)

        def answer(self, act):
            parts = self.path.split("?")[0].strip("/").split("/")
            try:
                if not secrets.compare_digest(parts[0].encode(), TOKEN.encode()):
                    return self.reply({"error": "not found"}, status=404)
                act(parts[1:])
            except (BrokenPipeError, ConnectionResetError):
                pass
            except (KeyError, IndexError):
                self.reply({"error": "not found"}, status=404)
            except Exception as error:
                self.reply({"error": str(error)}, status=500)

        def do_GET(self):
            self.answer(self.get)

        def do_POST(self):
            self.answer(self.post)

        def get(self, r):
            if not r:
                with open(os.path.join(ROOT, "viewer/index.html"), "rb") as f:
                    return self.reply(f.read(), "text/html; charset=utf-8")
            if r == ["comments"]:
                return self.reply(review.view())
            if r == ["doc"]:
                now = review.now
                return self.reply({"name": os.path.basename(pdf), "hash": now.hash, "pages": now.pages,
                                   "language": review.language})
            kind, version, page = r[0], review.versions[r[1]], int(r[2])
            if kind == "text":
                return self.reply(version.text(page))
            with open(version.image(page)[0], "rb") as f:
                self.reply(f.read(), "image/png")

        def post(self, r):
            act = {"put": review.put, "delete": review.delete, "clear": review.clear,
                   "send": review.send, "ack": review.ack, "language": review.speak}[r[0]]
            act(json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0)))))
            self.reply(review.view())

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    parent = os.getppid()

    def watch():
        while os.getppid() == parent:
            try:
                review.follow()
            except Exception as error:
                print(error, file=sys.stderr, flush=True)
            time.sleep(1)
        server.shutdown()

    threading.Thread(target=watch, daemon=True).start()
    say({"url": f"http://127.0.0.1:{server.server_port}/{TOKEN}/", "pages": len(review.now.pages), "path": pdf})
    server.serve_forever()
    cache.cleanup()


main()
