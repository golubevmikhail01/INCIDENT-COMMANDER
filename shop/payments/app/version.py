"""Which release of payments is running.

Baked into the Docker image at build time (see Dockerfile). payments has no
releases yet, so it is always 1.0 in Docker.
"""

import os

VERSION = os.environ.get("APP_VERSION", "dev")
