from collections.abc import Generator
from pathlib import Path
from sqlite3 import Connection as SQLiteConnection
from threading import Lock

from fastapi import Request
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.engine import Connection, make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import Pool

from backend.app.exceptions.base import AppException


def _enable_sqlite_foreign_keys(connection: SQLiteConnection, _record: object) -> None:
    # SQLite ignores changes to foreign_keys inside a transaction.
    previous_autocommit = connection.autocommit
    connection.autocommit = True
    try:
        connection.execute("PRAGMA foreign_keys=ON").close()
    finally:
        connection.autocommit = previous_autocommit


def create_db_engine(database_url: str, *, poolclass: type[Pool] | None = None) -> Engine:
    """Build an engine and prepare ordinary SQLite file paths before connecting."""
    url = make_url(database_url)
    if url.get_backend_name() != "sqlite":
        return create_engine(url, pool_pre_ping=True, poolclass=poolclass)

    database = url.database
    uses_file_uri = (
        database is not None
        and database.startswith("file:")
        and str(url.query.get("uri", "false")).lower() in ("true", "1", "yes", "on")
    )
    if database and database != ":memory:" and not uses_file_uri:
        Path(database).parent.mkdir(parents=True, exist_ok=True)

    engine = create_engine(
        url,
        pool_pre_ping=True,
        poolclass=poolclass,
        connect_args={"autocommit": False},
    )
    event.listen(engine, "connect", _enable_sqlite_foreign_keys)
    return engine


def create_session_factory(engine: Engine | Connection) -> sessionmaker[Session]:
    """Create sessions whose callers explicitly control write transactions."""
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def sqlite_database_file_exists(database_url: str | None) -> bool:
    """Check SQLite file existence without opening a URL that could create it."""
    if not database_url:
        return False
    url = make_url(database_url)
    if url.get_backend_name() != "sqlite":
        return True
    database = url.database
    if database in (None, "", ":memory:"):
        return True
    if database.startswith("file:"):
        # URI memory databases are intentionally process-local. File URIs are
        # left to SQLite's own URI handling; ordinary application URLs use paths.
        return str(url.query.get("mode", "")).lower() == "memory" or Path(
            database[5:].split("?", 1)[0]
        ).is_file()
    path = Path(database)
    return path.is_file()


class Database:
    """Own one lazily initialized engine and session factory per application."""

    def __init__(self, database_url: str | None) -> None:
        self._url = database_url
        self._resources: tuple[Engine, sessionmaker[Session]] | None = None
        self._lock = Lock()

    def _initialize(self) -> tuple[Engine, sessionmaker[Session]]:
        with self._lock:
            if self._resources is None:
                if not self._url:
                    raise AppException(
                        message="DATABASE_URL is not configured.",
                        error_code="DATABASE_NOT_CONFIGURED",
                        status_code=503,
                    )
                engine = create_db_engine(self._url)
                self._resources = (engine, create_session_factory(engine))
            return self._resources

    @property
    def engine(self) -> Engine:
        engine, _ = self._initialize()
        return engine

    def session(self) -> Session:
        _, sessions = self._initialize()
        return sessions()

    def check_connectivity(self) -> bool:
        """Check the configured database without creating SQLite files or directories."""
        if not sqlite_database_file_exists(self._url):
            return False
        return check_database_connectivity(self.engine)

    def dispose(self) -> None:
        with self._lock:
            if self._resources is not None:
                engine, _ = self._resources
                engine.dispose()


def get_db(request: Request) -> Generator[Session, None, None]:
    """Yield a request session. Closing rolls back any uncommitted work."""
    database: Database = request.app.state.database
    with database.session() as session:
        session.info["settings"] = request.app.state.settings
        yield session


def check_database_connectivity(engine: Engine) -> bool:
    """Execute a lightweight query to verify database connectivity."""
    try:
        if engine.dialect.name == "sqlite" and not sqlite_database_file_exists(str(engine.url)):
            return False
        with engine.connect() as connection:
            if connection.dialect.name == "sqlite":
                # Read the database header so a corrupt file fails the probe.
                connection.exec_driver_sql("PRAGMA schema_version").scalar_one()
                return True
            return connection.scalar(text("SELECT 1")) == 1
    except SQLAlchemyError:
        return False
