"""Run the BASIRA server.

    python3 -m basira_server --db basira.sqlite3 --port 8000
"""
from __future__ import annotations

import argparse
import os
import sys

from .app import DEFAULT_SITE_DIR
from .server import create_app, serve


def parse_args(argv=None):
    parser = argparse.ArgumentParser(prog="basira_server", description="BASIRA: engine + site + accounts on one port.")
    parser.add_argument("--db", default="basira.sqlite3", help="SQLite file (default: basira.sqlite3)")
    parser.add_argument("--port", type=int, default=8000, help="port (default: 8000)")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (0.0.0.0 for a container host)")
    parser.add_argument("--site", default=DEFAULT_SITE_DIR, help="folder with the site (default: ./site)")
    parser.add_argument("--threads", type=int, default=4, help="waitress worker threads (default: 4)")
    parser.add_argument("--no-signup", action="store_true", help="close self-serve signup; demo accounts only")
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    db_path = os.path.abspath(args.db)
    print("BASIRA server (demo)")
    print("  database  : %s" % db_path)
    print("  site      : %s" % os.path.abspath(args.site))
    print("  accounts  : demo@basira.example / demo2@basira.example  (password basira-demo-2026)")
    print("  listening : http://%s:%d" % (args.host, args.port))
    serve(
        db_path,
        host=args.host,
        port=args.port,
        threads=args.threads,
        site_dir=os.path.abspath(args.site),
        allow_signup=not args.no_signup,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
