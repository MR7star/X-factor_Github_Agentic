import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Approval queue")
try:
    items = request("/api/v1/approvals", token=api_token())
    if not items:
        st.info("No pending approvals in your authorized scope.")
    for item in items:
        with st.expander(f"{item['operation']} · {item['approval_id']} · {item['status']}"):
            st.json(item)
            reason = st.text_input("Decision reason", key=f"reason-{item['approval_id']}")
            left, right = st.columns(2)
            if left.button("Approve", key=f"approve-{item['approval_id']}"):
                request(f"/api/v1/approvals/{item['approval_id']}/approve", token=api_token(), method="POST",
                        body={"reason": reason})
                st.success("Approval recorded.")
                st.rerun()
            if right.button("Reject", key=f"reject-{item['approval_id']}"):
                request(f"/api/v1/approvals/{item['approval_id']}/reject", token=api_token(), method="POST",
                        body={"reason": reason})
                st.success("Rejection recorded.")
                st.rerun()
except APIError as exc:
    show_error(exc)
