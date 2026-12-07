from datetime import UTC, datetime
from decimal import Context, Decimal, InvalidOperation

from sqlalchemy import BigInteger, DateTime, TypeDecorator
from sqlalchemy.engine import Dialect

SQLITE_INTEGER_MAX = 2**63 - 1


def to_minor_units(value: Decimal | int) -> int:
    """Convert an exact major-unit amount to signed 64-bit cents."""
    if type(value) is int:
        value = Decimal(value)
    if not isinstance(value, Decimal):
        raise TypeError("Money must be a Decimal or an integer in major units.")
    if not value.is_finite():
        raise ValueError("Money must be finite.")

    context = Context(prec=19)
    try:
        hundredths = value.quantize(Decimal("0.01"), context=context)
    except InvalidOperation as exc:
        raise ValueError("Money exceeds the supported 64-bit range.") from exc
    if hundredths != value:
        raise ValueError("Money must be representable in whole cents.")

    minor_units = int(hundredths.scaleb(2, context=context))
    if not -2**63 <= minor_units <= SQLITE_INTEGER_MAX:
        raise ValueError("Money exceeds the supported 64-bit range.")
    return minor_units


def from_minor_units(value: int) -> Decimal:
    """Convert integer cents to Decimal without rounding aggregates."""
    amount = Decimal(value)
    return amount.scaleb(-2, context=Context(prec=len(amount.as_tuple().digits)))


class MinorUnits(TypeDecorator[Decimal]):
    """Expose Decimal major units while storing signed 64-bit integer cents."""

    impl = BigInteger
    cache_ok = True

    def process_bind_param(
        self, value: Decimal | int | None, dialect: Dialect
    ) -> int | None:
        return None if value is None else to_minor_units(value)

    def process_result_value(self, value: int | None, dialect: Dialect) -> Decimal | None:
        return None if value is None else from_minor_units(value)


class UTCDateTime(TypeDecorator[datetime]):
    """Normalize timestamps to UTC and restore timezone information on read."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(
        self, value: datetime | None, dialect: Dialect
    ) -> datetime | None:
        if value is None:
            return None
        if value.utcoffset() is None:
            raise ValueError("Timestamps must include a timezone.")
        return value.astimezone(UTC)

    def process_result_value(
        self, value: datetime | None, dialect: Dialect
    ) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value.astimezone(UTC)
