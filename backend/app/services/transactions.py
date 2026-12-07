from sqlalchemy import Table, false, update
from sqlalchemy.orm import Session


def acquire_sqlite_writer(session: Session, table: Table) -> None:
    """Enter SQLite's write transaction before any business reads."""
    if session.get_bind().dialect.name != "sqlite":
        raise RuntimeError("Enterprise writes require SQLite transaction handling.")
    # The driver's deferred transaction permits this zero-row statement to
    # acquire the database write lock without touching any application data.
    session.execute(update(table).where(false()).values(id=table.c.id))
