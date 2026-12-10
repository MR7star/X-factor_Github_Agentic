import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Independent verification and audit")
try:
    items = request("/api/v1/executions?limit=50", token=api_token())["items"]
    ids = [row["execution_id"] for row in items]
    if not ids:
        st.info("No executions yet. Submit a customer request to create verification and audit history.")
    selected = st.selectbox("Execution", ids) if ids else st.text_input("Execution UUID")
    if selected:
        left, right = st.columns(2)
        if left.button("Load audit timeline"):
            st.json(request(f"/api/v1/audit/executions/{selected}", token=api_token()))
        if right.button("Load verification records"):
            st.json(request(f"/api/v1/verification/executions/{selected}", token=api_token()))
except APIError as exc:
    show_error(exc)
