from collections.abc import Callable, Mapping
import logging
from sqlite3 import SQLITE_BUSY, SQLITE_LOCKED
from typing import Annotated

from pydantic import BaseModel, Field, TypeAdapter, ValidationError
from sqlalchemy.exc import SQLAlchemyError, TimeoutError
from sqlalchemy.orm import Session

from backend.app.schemas.common import ErrorCode, ToolError, ToolFailure, ToolInput, ToolSuccess
from backend.app.services.errors import BusinessError


logger = logging.getLogger(__name__)


def _failure(code: ErrorCode, message: str, *, retryable: bool = False) -> ToolFailure:
    return ToolFailure(error=ToolError(code=code, message=message, retryable=retryable))


class ToolDefinition[InputT: ToolInput, DataT: BaseModel]:
    """Discoverable contract and callable implementation for one service."""

    def __init__(
        self,
        description: str,
        input_schema: type[InputT],
        data_schema: type[DataT],
        service: Callable[[Session, InputT], DataT],
    ) -> None:
        self.name = service.__name__
        self.description = description
        self.input_schema = input_schema
        self.output_schema = TypeAdapter(
            Annotated[ToolSuccess[data_schema] | ToolFailure, Field(discriminator="success")]
        )
        self._success_schema = ToolSuccess[data_schema]
        self._service = service

    def __call__(
        self, payload: InputT | Mapping[str, object], *, session: Session
    ) -> ToolSuccess[DataT] | ToolFailure:
        try:
            request = self.input_schema.model_validate(payload)
        except ValidationError:
            return _failure(
                ErrorCode.INVALID_INPUT, "Input failed validation. Check the tool's input schema."
            )

        try:
            with session.begin():
                # A caller can reuse an idle session across tools. Reload any
                # retained ORM objects inside the new transaction's snapshot.
                session.expire_all()
                response = self.execute_in_transaction(request, session=session)
            return response
        except BusinessError as exc:
            return _failure(exc.code, str(exc))
        except SQLAlchemyError as exc:
            sqlite_code = getattr(getattr(exc, "orig", None), "sqlite_errorcode", None)
            locked = isinstance(sqlite_code, int) and (sqlite_code & 0xFF) in (SQLITE_BUSY, SQLITE_LOCKED)
            if isinstance(exc, TimeoutError) or locked:
                return _failure(
                    ErrorCode.DATABASE_BUSY, "The database is busy. Retry the request.", retryable=True
                )
            logger.error("Database operation failed in tool %s (%s)", self.name, type(exc).__name__)
            return _failure(ErrorCode.DATABASE_ERROR, "The database operation failed.")
        except Exception as exc:
            logger.error("Unexpected failure in tool %s (%s)", self.name, type(exc).__name__)
            return _failure(ErrorCode.INTERNAL_ERROR, "The tool could not complete the operation.")

    implementation = __call__

    def execute_in_transaction(self, request: InputT, *, session: Session) -> ToolSuccess[DataT]:
        """Execute a validated request inside a caller-owned transaction."""
        if not session.in_transaction():
            raise RuntimeError("An active transaction is required.")
        return self._success_schema(data=self._service(session, request))
