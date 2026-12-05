"""WSGI entry point for shared hosting (PythonAnywhere and friends).

    from wsgi import application

Set BASIRA_DB to choose the SQLite file; it defaults to basira.sqlite3 next to
this file.
"""
import os

from basira_server.server import create_app

application = create_app(
    os.environ.get("BASIRA_DB", os.path.join(os.path.dirname(os.path.abspath(__file__)), "basira.sqlite3")),
    site_dir=os.environ.get("BASIRA_SITE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")),
    allow_signup=os.environ.get("BASIRA_SIGNUP", "1") != "0",
)
