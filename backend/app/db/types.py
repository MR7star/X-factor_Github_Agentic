from datetime import UTC, datetime
from decimal import Context, Decimal, InvalidOperation

from sqlalchemy import BigInteger, DateTime, TypeDecorator
from sqlalchemy.engine import Dialect


class MinorUnits(TypeDecorator[Decimal]):
    """Expose Decimal major units while storing signed 64-bit integer cents."""

    impl = BigInteger
    cache_ok = True

    def process_bind_param(
        self, value: Decimal | int | None, dialect: Dialect
    ) -> int | None:
        if value is None:
            return None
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
        if not -(2**63) <= minor_units < 2**63:
            raise ValueError("Money exceeds the supported 64-bit range.")
        return minor_units

    def process_result_value(self, value: int | None, dialect: Dialect) -> Decimal | None:
        if value is None:
            return None
        return Decimal(value).scaleb(-2, context=Context(prec=19))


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
