"""Local web server for the monitor. Python 3 standard library only."""
import http.server, os, socket, sys, threading, urllib.error, urllib.request, webbrowser

PORT = 8765
ROOT = os.path.dirname(os.path.abspath(__file__))
FILES = {"/": "index.html", "/index.html": "index.html", "/style.css": "style.css",
         "/app.js": "app.js", "/pro.js": "pro.js", "/terminal.js": "terminal.js", "/chart.js": "chart.js", "/flow.js": "flow.js",
         "/vendor/lightweight-charts.standalone.production.js": "vendor/lightweight-charts.standalone.production.js", "/calc.js": "calc.js"}
TYPES = {"html": "text/html", "css": "text/css", "js": "text/javascript"}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        if path.startswith("/api/v5/market/"):          # public market data only
            return self.proxy()
        name = FILES.get(path)
        if not name:
            return self.send_error(404)
        with open(os.path.join(ROOT, name), "rb") as f:
            self.reply(200, TYPES[name.rsplit(".", 1)[1]], f.read())

    def proxy(self):
        url = "https://api.bybit.com" + self.path[len("/api"):]
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "bybit-monitor"})
            with urllib.request.urlopen(req, timeout=15) as r:
                self.reply(r.status, "application/json", r.read())
        except urllib.error.HTTPError as e:
            print("Bybit answered", e.code)
            self.reply(e.code, "application/json", e.read())
        except Exception as e:
            print("Cannot reach Bybit:", e)
            self.reply(502, "application/json", b"{}")

    def reply(self, code, ctype, body):
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    lan = "--phone" in sys.argv
    try:
        server = http.server.ThreadingHTTPServer(("0.0.0.0" if lan else "127.0.0.1", PORT), Handler)
    except OSError:
        sys.exit(f"Port {PORT} is busy. Is the monitor already running?")
    url = f"http://127.0.0.1:{PORT}"
    print(f"Monitor running at {url}  (keep this window open, Ctrl+C to stop)")
    if lan:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("8.8.8.8", 80))     # sends nothing, only picks the Wi-Fi address
            print(f"On your phone (same Wi-Fi) open:  http://{s.getsockname()[0]}:{PORT}")
        except OSError:
            print("No network found for phone access.")
        finally:
            s.close()
    threading.Timer(1, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
