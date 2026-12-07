from collections.abc import Iterator
from contextlib import closing, contextmanager
from math import ceil
from sqlite3 import Error as SQLiteError
from time import monotonic

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from backend.app.db.session import Database, create_session_factory


class DeadlineReached(Exception):
    """The run's monotonic deadline has elapsed."""


def remaining_time(deadline: float) -> float:
    remaining = deadline - monotonic()
    if remaining <= 0:
        raise DeadlineReached
    return remaining


@contextmanager
def transaction(database: Database, deadline: float) -> Iterator[Session]:
    """Keep authorization and the enterprise operation in one bounded transaction."""
    remaining_time(deadline)
    try:
        with database.engine.connect() as connection:
            if connection.dialect.name != "sqlite":
                raise ValueError("Agent transactions require SQLite.")
            driver = connection.connection.driver_connection
            with closing(driver.execute("PRAGMA busy_timeout")) as cursor:
                normal_timeout = cursor.fetchone()[0]

            def set_busy_budget() -> None:
                milliseconds = min(normal_timeout, ceil(remaining_time(deadline) * 1000))
                driver.execute(f"PRAGMA busy_timeout = {milliseconds}").close()

            driver.set_progress_handler(lambda: int(monotonic() >= deadline), 1000)
            try:
                set_busy_budget()
                with create_session_factory(connection).begin() as session:
                    yield session
                    session.flush()
                    set_busy_budget()
            finally:
                if not connection.invalidated:
                    driver.set_progress_handler(None, 0)
                    driver.execute(f"PRAGMA busy_timeout = {normal_timeout}").close()
    except (SQLAlchemyError, SQLiteError):
        if monotonic() >= deadline:
            raise DeadlineReached from None
        raise
