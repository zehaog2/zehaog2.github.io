#!/usr/bin/env python3
"""Vercel serverless handler for the party seating CP-SAT optimizer."""
import json
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent / "Party_Seating"
sys.path.insert(0, str(ROOT))

from limits import Limited, allowance  # noqa: E402
from party_cpsat import DEFAULTS, MAX_N, check, solve, solver_max_seconds, workers  # noqa: E402

PORT = int(os.environ.get("PORT", 8765))
MAX_BODY = 2000  # the page sends about 100 characters
FIXED = "public, s-maxage=86400"  # Vercel answers these from its cache until the next deploy, without starting the function


class handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json_response(self, code, data, headers=(), cache="no-store"):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", cache)
        for name, value in headers:
            self.send_header(name, value)
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/defaults":
            self._json_response(200, DEFAULTS, cache=FIXED)
            return
        if path == "/api/config":
            self._json_response(200, {"port": PORT, "maxN": MAX_N}, cache=FIXED)
            return
        self.send_error(404)

    def do_POST(self):
        path = urlparse(self.path).path
        if path != "/api/run":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 <= length <= MAX_BODY:
                raise ValueError("That request is too large")
            body = json.loads(self.rfile.read(length) or b"{}")
            check(body)  # bad settings are turned away before they cost anything
            # Vercel sets this header itself, so a visitor cannot fake another address
            address = self.headers.get("x-forwarded-for", "").split(",")[0].strip()
            with allowance(address, worst=solver_max_seconds() * workers()) as shared:
                result = solve(body, write_js=False, verbose=False)
            self._json_response(200, result, [("X-Limit-Count", "shared" if shared else "local")])
        except Limited as exc:
            self._json_response(429, {"error": str(exc), "busy": exc.busy}, [("Retry-After", str(exc.wait))])
        except (ValueError, TypeError, OverflowError, RecursionError) as exc:
            self._json_response(400, {"error": str(exc)[:200]})
        except Exception:
            traceback.print_exc()  # details go to the Vercel log, not to the visitor
            self._json_response(500, {"error": "The optimizer hit a problem. Try other settings."})
