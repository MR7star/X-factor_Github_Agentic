import streamlit as st
from uuid import uuid4

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Resolution workspace")
st.session_state.setdefault("submission_key", uuid4().hex)
with st.form("execution"):
    text = st.text_area("Customer request", placeholder="Please check my order…", max_chars=4000)
    submit = st.form_submit_button("Submit request", type="primary")
if submit:
    try:
        result = request("/api/v1/executions", token=api_token(), method="POST", body={"request": text},
                         extra_headers={"Idempotency-Key": st.session_state.submission_key})
        st.session_state.submission_key = uuid4().hex
        st.session_state.last_execution = result["execution_id"]
        st.success(f"Execution {result['execution_id']} · {result['status']}")
        st.write(result.get("final_response") or "The request is being processed.")
        if result.get("approval_id"):
            st.warning(f"Waiting for approval {result['approval_id']}.")
        st.json(result)
    except APIError as exc:
        show_error(exc)

execution_id = st.session_state.get("last_execution")
if execution_id:
    st.subheader("Current execution")
    try:
        current = request(f"/api/v1/executions/{execution_id}", token=api_token())
        st.write(f"Execution status: **{current['status']}**")
        if current.get("approval_id"):
            approval = request(f"/api/v1/executions/{execution_id}/approval", token=api_token())
            st.write(f"Approval: **{approval['status']}** · expires {approval['expires_at']}")
            if approval["status"] == "APPROVED" and st.button("Resume approved operation"):
                resumed = request(f"/api/v1/executions/{execution_id}/resume", token=api_token(), method="POST")
                st.success(resumed["status"])
                st.write(resumed.get("final_response"))
        st.caption(current.get("final_response") or "The execution is waiting for its next permitted step.")
    except APIError as exc:
        show_error(exc)
