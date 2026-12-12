"""Run FastAPI for Playwright in the harness-owned working directory."""

import os
import json
from pathlib import Path
import socket

import uvicorn

from backend.app.core.config import get_settings


def main() -> None:
    settings = get_settings()
    directory = Path.cwd().resolve()
    if (
        not directory.name.startswith("xfactor-browser-")
        or settings.APP_ENV != "test"
        or settings.EXECUTION_MODE != "DEMO"
        or settings.DATABASE_URL != f"sqlite:///{(directory / 'auth.sqlite').as_posix()}"
        or Path(settings.POLICY_INDEX_DIRECTORY).resolve() != directory / "policy-index"
    ):
        raise RuntimeError("Playwright requires isolated DEMO settings.")

    from backend.app.auth.security import hash_password
    from backend.app.main import app
    from backend.app.models import AppUser
    from starlette.responses import PlainTextResponse

    accounts = json.loads(os.environ["XF_E2E_ACCOUNTS"])
    if set(accounts) != {"CUSTOMER", "APPROVER", "ADMIN"}:
        raise RuntimeError("Playwright role accounts are incomplete.")

    with app.state.database.session() as session:
        session.add_all(
            [
                AppUser(
                    email=accounts[role]["email"],
                    password_hash=hash_password(accounts[role]["password"]),
                    role=role,
                )
                for role in ("CUSTOMER", "APPROVER", "ADMIN")
            ]
            + [
                AppUser(
                    email=os.environ["XF_E2E_EMAIL"],
                    password_hash=hash_password(os.environ["XF_E2E_PASSWORD"]),
                    role="ADMIN",
                )
            ]
        )
        session.commit()

    @app.get("/__playwright_identity", include_in_schema=False)
    async def identify() -> PlainTextResponse:
        return PlainTextResponse(os.environ["XF_E2E_IDENTITY"], headers={"Cache-Control": "no-store"})

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        Path("backend-port").write_text(str(listener.getsockname()[1]), encoding="ascii")
        uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning")).run(
            sockets=[listener]
        )


if __name__ == "__main__":
    main()
