import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Resolution overview")
try:
    runtime = request("/api/v1/runtime", token=api_token())
    provider_label = "GOOGLE GEMINI" if runtime["reasoning_provider"] == "gemini" else runtime["reasoning_provider"].upper()
    if runtime["execution_mode"] == "DEMO":
        st.info(f"DETERMINISTIC DEMO · {runtime['reasoning_model']} · Policy index {'ready' if runtime['policy_index_ready'] else 'not ready'}")
    else:
        st.info(f"LIVE AI — {provider_label} · {runtime['reasoning_model']} · Embeddings: "
                f"{runtime['embedding_provider']} / {runtime['embedding_model']} · Policy index "
                f"{'ready' if runtime['policy_index_ready'] else 'not ready'}")
    data = request("/api/v1/dashboard/summary", token=api_token())
    cols = st.columns(5)
    for col, label, key in zip(cols, ("Executions", "Pending approvals", "Orders", "Payments", "Refunds"),
                               ("executions", "pending_approvals", "orders", "payments", "refunds")):
        col.metric(label, data[key])
    st.info("Use the resolution workspace to submit a customer request. Business operations are simulated.")
except APIError as exc:
    show_error(exc)
