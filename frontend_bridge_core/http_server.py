"""HTTP server configured for concurrent desktop and mobile bridge bursts."""

from __future__ import annotations

from http.server import ThreadingHTTPServer

BRIDGE_REQUEST_QUEUE_SIZE = 128


class BridgeThreadingHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer with a larger listen backlog for UI request bursts."""

    request_queue_size = BRIDGE_REQUEST_QUEUE_SIZE
    daemon_threads = True
