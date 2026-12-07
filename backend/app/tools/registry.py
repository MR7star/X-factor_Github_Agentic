from backend.app.schemas import enterprise as contracts
from backend.app.services import customers, inventory, orders, payments, replacements
from backend.app.tools.runtime import ToolDefinition


get_customer_details = ToolDefinition(
    "Find a customer by UUID or email and return basic account information.",
    contracts.CustomerLookup, contracts.CustomerDetails, customers.get_customer_details,
)
get_customer_orders = ToolDefinition(
    "List order summaries for a customer.",
    contracts.CustomerLookup, contracts.CustomerOrders, customers.get_customer_orders,
)
get_order_details = ToolDefinition(
    "Read an order with its items, quantities, prices, and timestamps.",
    contracts.OrderLookup, contracts.OrderDetails, orders.get_order_details,
)
get_order_status = ToolDefinition(
    "Read an order's current status, total, and timestamps.",
    contracts.OrderLookup, contracts.OrderSummary, orders.get_order_status,
)
check_inventory = ToolDefinition(
    "Read available and reserved stock across warehouses or at a specified warehouse.",
    contracts.InventoryLookup, contracts.InventorySnapshot, inventory.check_inventory,
)
reserve_inventory = ToolDefinition(
    "Move available stock into reserved stock atomically across eligible warehouses.",
    contracts.ChangeInventoryInput, contracts.InventoryChange, inventory.reserve_inventory,
)
release_inventory = ToolDefinition(
    "Return general reserved stock to available stock without releasing replacement holds.",
    contracts.ChangeInventoryInput, contracts.InventoryChange, inventory.release_inventory,
)
get_payment_details = ToolDefinition(
    "Read a payment by UUID or reference with its amount, status, and associated order.",
    contracts.PaymentLookup, contracts.PaymentDetails, payments.get_payment_details,
)
get_order_payments = ToolDefinition(
    "List payments recorded for an order.",
    contracts.OrderLookup, contracts.OrderPayments, payments.get_order_payments,
)
get_refundable_amount = ToolDefinition(
    "Calculate a payment's refundable amount after processed and reserved refunds.",
    contracts.PaymentLookup, contracts.RefundableAmount, payments.get_refundable_amount,
)
process_refund = ToolDefinition(
    "Record a simulated refund with a persistent idempotency key.",
    contracts.RefundInput, contracts.RefundDetails, payments.process_refund,
)
process_replacement = ToolDefinition(
    "Record a replacement for a delivered order item and reserve its warehouse stock.",
    contracts.ReplacementInput, contracts.ReplacementDetails, replacements.process_replacement,
)

TOOL_REGISTRY = {
    tool.name: tool
    for tool in (
        get_customer_details, get_customer_orders, get_order_details, get_order_status,
        check_inventory, reserve_inventory, release_inventory,
        get_payment_details, get_order_payments, get_refundable_amount,
        process_refund, process_replacement,
    )
}
