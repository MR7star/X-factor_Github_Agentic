import streamlit as st

from frontend.api import APIError, request

st.set_page_config(page_title="X-Factor Resolution", page_icon="📦", layout="wide")


def login() -> None:
    st.title("X-Factor Resolution Center")
    st.caption("Authenticated enterprise resolution workspace")
    if st.session_state.get("access_token"):
        try:
            st.session_state.user = request("/api/v1/auth/me", token=st.session_state.access_token)
        except APIError as exc:
            if exc.status_code == 401:
                st.session_state.pop("access_token", None)
                st.session_state.pop("user", None)
                st.rerun()
            st.error(str(exc))
            st.stop()
        pages = [
            st.Page("frontend/pages/overview.py", title="Overview", icon="📊", default=True),
            st.Page("frontend/pages/workspace.py", title="Resolution workspace", icon="🧭"),
            st.Page("frontend/pages/history.py", title="Execution history", icon="🗂️"),
            st.Page("frontend/pages/enterprise.py", title="Enterprise explorer", icon="🏢"),
            st.Page("frontend/pages/policy.py", title="Policy intelligence", icon="📚"),
            st.Page("frontend/pages/audit.py", title="Verification & audit", icon="🔎"),
        ]
        if st.session_state.user.get("role") in {"APPROVER", "ADMIN"}:
            pages.insert(3, st.Page("frontend/pages/approvals.py", title="Approvals", icon="✅"))
        st.navigation(pages).run()
        return
    with st.form("login-form"):
        email = st.text_input("Email", autocomplete="username")
        password = st.text_input("Password", type="password", autocomplete="current-password")
        submitted = st.form_submit_button("Sign in", type="primary")
    if submitted:
        try:
            result = request("/api/v1/auth/login", method="POST", body={"email": email, "password": password})
            st.session_state.access_token = result["access_token"]
            st.rerun()
        except APIError as exc:
            st.error("Sign in failed. Check the credentials and API connection.")


login()
