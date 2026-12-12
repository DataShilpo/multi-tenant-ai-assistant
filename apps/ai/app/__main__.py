import asyncio
import os
import selectors
import sys

import uvicorn

from .envfile import load_env_file

load_env_file()

from .main import create_app


def selector_loop() -> asyncio.AbstractEventLoop:
    return asyncio.SelectorEventLoop(selectors.SelectSelector())


def main() -> None:
    config = uvicorn.Config(
        create_app(), host=os.environ.get("AI_HOST", "0.0.0.0"), port=int(os.environ.get("AI_PORT", "8000")), log_level="info"
    )
    server = uvicorn.Server(config)
    if sys.platform == "win32":
        # Windows' default event loop (Proactor) cannot run psycopg's async mode, so use the selector loop there.
        asyncio.run(server.serve(), loop_factory=selector_loop)
    else:
        server.run()


if __name__ == "__main__":
    main()
