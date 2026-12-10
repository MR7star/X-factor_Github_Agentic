import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Resolution overview")
try:
    data = request("/api/v1/dashboard/summary", token=api_token())
    cols = st.columns(5)
    for col, label, key in zip(cols, ("Executions", "Pending approvals", "Orders", "Payments", "Refunds"),
                               ("executions", "pending_approvals", "orders", "payments", "refunds")):
        col.metric(label, data[key])
    st.info("Use the resolution workspace to submit a customer request. Business operations are simulated.")
except APIError as exc:
    show_error(exc)
