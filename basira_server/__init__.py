"""BASIRA server: the Python engine behind the static site.

Standard library only: an ``http.server`` based JSON API plus static file
serving from the same origin, so the copied site can call the API directly.
"""

__version__ = "1.0.0"

import os
import sys


def _ensure_engine_on_path() -> None:
    """Find ``basira_engine`` next to this project without installing it.

    The engine is a plain package, so putting its folder on ``sys.path`` is
    enough. Set ``BASIRA_ENGINE`` to point somewhere else.
    """
    try:
        import basira_engine  # noqa: F401

        return
    except ImportError:
        pass

    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    candidates = [
        os.environ.get("BASIRA_ENGINE", ""),
        os.path.join(os.path.dirname(here), "basira-engine"),
        os.path.join(here, "basira-engine"),
        os.path.join(here, "vendor", "basira-engine"),
    ]
    for candidate in candidates:
        if candidate and os.path.isfile(os.path.join(candidate, "basira_engine", "__init__.py")):
            sys.path.insert(0, candidate)
            return


_ensure_engine_on_path()

from .service import BasiraService, ServiceError  # noqa: E402

__all__ = ["BasiraService", "ServiceError", "__version__"]
