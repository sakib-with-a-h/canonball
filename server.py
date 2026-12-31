"""CANONBALL local server.

Serves the site (/) and the Data Studio (/editor/), and lets the Data Studio save
data/multiverse.json. Standard library only:

    python server.py            # http://127.0.0.1:8765
    python server.py 9000       # another port

API
  GET  /api/meta   -> {"mtime": float, "size": int, "writable": true}
  GET  /api/data   -> the current multiverse JSON
  PUT  /api/data   -> replace it (JSON body). The previous file is kept in data/backups/.
"""
import datetime
import json
import os
import sys
import tempfile
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data", "multiverse.json")
BACKUPS = os.path.join(ROOT, "data", "backups")
KEEP_BACKUPS = 40
MAX_BODY = 25 * 1024 * 1024
FORMAT = "canonball-multiverse"


def meta():
    st = os.stat(DATA)
    return {"mtime": st.st_mtime, "size": st.st_size, "writable": True}


def check_doc(doc):
    """Light structural check. The Data Studio does the full validation before saving."""
    if not isinstance(doc, dict) or doc.get("format") != FORMAT:
        return f'not a Canonball multiverse document (missing "format": "{FORMAT}")'
    for key in ("universes", "titles", "characters", "events"):
        if not isinstance(doc.get(key), list):
            return f'"{key}" must be a list'
    seen = set()
    for key in ("universes", "titles", "characters", "events"):
        for item in doc[key]:
            if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
                return f'every entry in "{key}" needs a string "id"'
            if item["id"] in seen:
                return f'duplicate id "{item["id"]}"'
            seen.add(item["id"])
    return None


def backup():
    if not os.path.exists(DATA):
        return False
    os.makedirs(BACKUPS, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    with open(DATA, "rb") as src, open(os.path.join(BACKUPS, f"multiverse-{stamp}.json"), "wb") as dst:
        dst.write(src.read())
    old = sorted(f for f in os.listdir(BACKUPS) if f.startswith("multiverse-") and f.endswith(".json"))
    for f in old[:-KEEP_BACKUPS]:
        try:
            os.remove(os.path.join(BACKUPS, f))
        except OSError:
            pass
    return True


def write_atomic(text):
    os.makedirs(os.path.dirname(DATA), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(DATA), prefix=".multiverse-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp, DATA)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        # Data must always be fresh; static files may be cached briefly.
        if self.path.startswith("/api/") or self.path.split("?")[0].endswith(".json"):
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/meta"):
            return  # the site polls this; keep the console readable
        sys.stderr.write("%s - %s\n" % (self.log_date_time_string(), fmt % args))

    def send_json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def same_origin(self):
        """Refuse writes from other websites (a page elsewhere can't edit your data)."""
        origin = self.headers.get("Origin")
        if origin is None:
            return True  # not a browser cross-site request (e.g. curl)
        host = self.headers.get("Host", "")
        return origin in (f"http://{host}", f"https://{host}")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/meta":
            try:
                return self.send_json(200, meta())
            except FileNotFoundError:
                return self.send_json(404, {"error": "data/multiverse.json not found"})
        if path == "/api/data":
            try:
                with open(DATA, "rb") as f:
                    body = f.read()
            except FileNotFoundError:
                return self.send_json(404, {"error": "data/multiverse.json not found"})
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path.startswith("/data/backups"):
            return self.send_error(HTTPStatus.NOT_FOUND)
        return super().do_GET()

    def do_PUT(self):
        if self.path.split("?")[0] != "/api/data":
            return self.send_error(HTTPStatus.NOT_FOUND)
        if not self.same_origin():
            return self.send_json(403, {"error": "cross-origin writes are not allowed"})
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            return self.send_json(415, {"error": "send application/json"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            return self.send_json(413, {"error": f"body must be 1 byte to {MAX_BODY // (1024 * 1024)} MB"})
        raw = self.rfile.read(length)
        try:
            doc = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as e:
            return self.send_json(400, {"error": f"invalid JSON: {e}"})
        problem = check_doc(doc)
        if problem:
            return self.send_json(422, {"error": problem})
        try:
            backed_up = backup()
            write_atomic(json.dumps(doc, ensure_ascii=False, indent=1))
        except OSError as e:
            return self.send_json(500, {"error": f"could not write the file: {e}"})
        return self.send_json(200, {"ok": True, "backup": backed_up, **meta()})

    def do_POST(self):
        return self.do_PUT()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    host = os.environ.get("CANONBALL_HOST", "127.0.0.1")
    httpd = ThreadingHTTPServer((host, port), Handler)
    print(f"CANONBALL running")
    print(f"  Site:        http://{host}:{port}/")
    print(f"  Data Studio: http://{host}:{port}/editor/")
    print(f"  Data file:   {DATA}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
