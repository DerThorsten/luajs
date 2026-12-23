"""Static server for the repository, with the headers threads need.

python tests/serve.py [port]   ->  http://127.0.0.1:8123/demo/index.html
"""
import functools
import gzip
import http.server
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Handler(http.server.SimpleHTTPRequestHandler):
    isolated = True  # cross-origin isolation: SharedArrayBuffer, so threads

    def end_headers(self):
        if self.isolated:
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        # The repodata of the test channel is compressed, as GitHub Pages
        # serves it: the solver of mambajs fails on that (see src/install.js).
        if not (self.path.startswith("/channel/") and self.path.endswith(".json")):
            return super().do_GET()
        data = gzip.compress((ROOT / self.path[1:]).read_bytes())
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class PlainHandler(Handler):
    isolated = False


def server(port=0, isolated=True):
    handler = functools.partial(Handler if isolated else PlainHandler, directory=str(ROOT))
    return http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)


if __name__ == "__main__":
    httpd = server(int(sys.argv[1]) if len(sys.argv) > 1 else 8123)
    print(f"http://127.0.0.1:{httpd.server_port}/demo/index.html  (threads: add ?threads=1)")
    httpd.serve_forever()
