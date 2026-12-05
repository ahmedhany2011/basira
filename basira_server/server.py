"""Production entry point: waitress in front of the WSGI app.

waitress is a pure-Python WSGI server: no compiled extensions, works on any
platform, and it is what PythonAnywhere-style shared hosting expects to find a
WSGI callable for. It replaces the development http.server entirely.
"""
from __future__ import annotations

import os

from .app import DEFAULT_SITE_DIR, BasiraApp
from .demo_seed import seed_demo_accounts


def create_app(db_path: str, site_dir: str = DEFAULT_SITE_DIR, allow_signup: bool = True) -> BasiraApp:
    app = BasiraApp(db_path, site_dir=site_dir, allow_signup=allow_signup)
    seed_demo_accounts(db_path, app.auth)
    return app


def serve(db_path: str, host: str = "127.0.0.1", port: int = 8000, threads: int = 4,
          site_dir: str = DEFAULT_SITE_DIR, allow_signup: bool = True) -> None:
    try:
        from waitress import serve as waitress_serve
    except ImportError:
        raise SystemExit(
            "waitress is not installed. Run:  python3 -m pip install -r requirements.txt\n"
            "(This server does not fall back to http.server: it is a public demo, not a dev box.)"
        )
    app = create_app(db_path, site_dir=site_dir, allow_signup=allow_signup)
    waitress_serve(
        app,
        host=host,
        port=port,
        threads=threads,
        ident="basira",
        server_name="basira",
        connection_limit=100,
        channel_timeout=30,
        max_request_body_size=128 * 1024,
        url_scheme=os.environ.get("BASIRA_URL_SCHEME", "http"),
        clear_untrusted_proxy_headers=True,
    )
