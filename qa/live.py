"""Run a local test server on an OS-assigned port with a temporary database."""
from contextlib import contextmanager
import socket
import threading
import time

import uvicorn


@contextmanager
def serve(app):
    server = uvicorn.Server(uvicorn.Config(app,log_level="error",ws="none",lifespan="off"))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        thread = threading.Thread(target=server.run,kwargs={"sockets":[sock]},daemon=True)
        thread.start()
        try:
            timeout = time.monotonic()+10
            while not server.started:
                if not thread.is_alive() or time.monotonic()>timeout:
                    raise RuntimeError("The local test server failed to start")
                time.sleep(0.01)
            yield url
        finally:
            server.should_exit = True
            thread.join(10)
            if thread.is_alive():
                raise RuntimeError("The local test server failed to stop")
