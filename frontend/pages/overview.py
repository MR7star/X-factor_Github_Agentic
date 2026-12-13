import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Resolution overview")
try:
    runtime = request("/api/v1/runtime", token=api_token())
    provider_label = "GOOGLE GEMINI" if runtime["reasoning_provider"] == "gemini" else runtime["reasoning_provider"].upper()
    if runtime["execution_mode"] == "DEMO":
        st.info(f"DETERMINISTIC DEMO · {runtime['reasoning_model']} · Policy index {runtime['policy_index_status']}")
    else:
        st.info(f"LIVE MODE · {provider_label} · {runtime['reasoning_model']} · Provider connectivity "
                f"{runtime['reasoning_connectivity']} · Embeddings: {runtime['embedding_provider']} / "
                f"{runtime['embedding_model']} ({runtime['embedding_configuration']}) · Policy index "
                f"{runtime['policy_index_status']}")
        if runtime["agent_execution_status"] == "unavailable":
            st.warning("Agent execution is unavailable because provider credentials are not configured.")
        elif runtime["agent_execution_status"] == "configured_unverified":
            st.caption("Provider credentials are configured; connectivity, quota, and successful execution are unverified.")
    data = request("/api/v1/dashboard/summary", token=api_token())
    cols = st.columns(5)
    for col, label, key in zip(cols, ("Executions", "Pending approvals", "Orders", "Payments", "Refunds"),
                               ("executions", "pending_approvals", "orders", "payments", "refunds")):
        col.metric(label, data[key])
    st.info("Use the resolution workspace to submit a customer request. Business operations are simulated.")
except APIError as exc:
    show_error(exc)
