import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Execution history")
try:
    result = request("/api/v1/executions?limit=50", token=api_token())
    items = result["items"]
    if not items:
        st.info("No executions yet. Submit a customer request in the Resolution workspace to begin.")
    else:
        st.dataframe(items, use_container_width=True, hide_index=True)
    ids = [row["execution_id"] for row in items]
    if ids:
        selected = st.selectbox("Execution details", ids)
        st.json(request(f"/api/v1/executions/{selected}", token=api_token()))
        if st.button("Load timeline"):
            st.json(request(f"/api/v1/audit/executions/{selected}", token=api_token()))
except APIError as exc:
    show_error(exc)
