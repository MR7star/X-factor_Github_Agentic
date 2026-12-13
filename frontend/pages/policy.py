import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Policy intelligence")
try:
    readiness = request("/api/v1/policy/readiness", token=api_token())
    st.caption(f"Retrieval status: {readiness['status']} · Policy index: {readiness['index_status']}")
    with st.form("policy-search"):
        query = st.text_input("Search policy", max_chars=1000)
        category = st.selectbox("Category", ["All", "refund", "replacement", "inventory", "returns",
                                               "payment_disputes", "approvals", "escalation", "exceptions"])
        submitted = st.form_submit_button("Search")
    if submitted and len(query.strip()) < 3:
        st.warning("Enter at least 3 characters to search policy.")
    elif submitted:
        data = {"query": query, "result_count": 10}
        if category != "All":
            data["category"] = category
        st.json(request("/api/v1/policy/search", token=api_token(), method="POST", body=data))
    st.subheader("Active documents")
    st.json(request("/api/v1/policy/documents", token=api_token()))
except APIError as exc:
    show_error(exc)
