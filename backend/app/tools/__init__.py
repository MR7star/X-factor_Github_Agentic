"""Enterprise tools callable with a payload and an injected session."""

from backend.app.tools.registry import (
    TOOL_REGISTRY,
    check_inventory,
    get_customer_details,
    get_customer_orders,
    get_order_details,
    get_order_payments,
    get_order_status,
    get_payment_details,
    get_refundable_amount,
    process_refund,
    process_replacement,
    release_inventory,
    reserve_inventory,
)

__all__ = [
    "TOOL_REGISTRY",
    "check_inventory",
    "get_customer_details",
    "get_customer_orders",
    "get_order_details",
    "get_order_payments",
    "get_order_status",
    "get_payment_details",
    "get_refundable_amount",
    "process_refund",
    "process_replacement",
    "release_inventory",
    "reserve_inventory",
]
