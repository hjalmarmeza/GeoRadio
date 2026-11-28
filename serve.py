import http.server
import socketserver
import os
import threading
import sys

DIRECTORY = os.path.dirname(os.path.abspath(__file__))

class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

def start_server(port):
    class ReuseServer(socketserver.TCPServer):
        allow_reuse_address = True
    try:
        with ReuseServer(("", port), NoCacheHandler) as httpd:
            print(f"Serving GeoRadio-Lab on port {port} without cache...", flush=True)
            httpd.serve_forever()
    except Exception as e:
        print(f"Port {port} error: {e}", flush=True)

if __name__ == '__main__':
    ports = [8080, 8085]
    threads = []
    for p in ports:
        t = threading.Thread(target=start_server, args=(p,), daemon=False)
        t.start()
        threads.append(t)
    for t in threads:
        t.join()
