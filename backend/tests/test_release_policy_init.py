"""Release initialization must never overwrite an existing policy store."""

from pathlib import Path

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import func, select

from backend.app.db.session import Database
from backend.app.models import PolicyDocument
from backend.app.policy.embeddings import FakeEmbeddingProvider
from backend.app.policy.index import PolicyVectorIndex
from backend.release_policy_init import initialize_demo_policy


def test_fresh_demo_policy_initializes_once_and_validates_on_restart(tmp_path: Path) -> None:
    url = f"sqlite:///{(tmp_path / 'release.db').as_posix()}"
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", url)
    command.upgrade(config, "head")
    database = Database(url)
    policies = Path(__file__).resolve().parents[1] / "policies"
    index_root = tmp_path / "index"
    try:
        first = initialize_demo_policy(database, str(policies), str(index_root))
        assert first.startswith("Initialized DEMO policy index with ")
        with database.session() as session:
            document_count = session.scalar(select(func.count()).select_from(PolicyDocument))
            index = PolicyVectorIndex(index_root, FakeEmbeddingProvider())
            _, chunk_ids = index._load(session)
        assert document_count == 5
        assert chunk_ids
        pointer = (index.root / "CURRENT").read_bytes()

        second = initialize_demo_policy(database, str(policies), str(index_root))
        assert second.startswith("Validated existing DEMO policy index with ")
        assert (index.root / "CURRENT").read_bytes() == pointer
        with database.session() as session:
            assert session.scalar(select(func.count()).select_from(PolicyDocument)) == document_count

        (index.root / "CURRENT").unlink()
        with pytest.raises(RuntimeError, match="failed validation"):
            initialize_demo_policy(database, str(policies), str(index_root))
        assert not (index.root / "CURRENT").exists()
    finally:
        database.dispose()
