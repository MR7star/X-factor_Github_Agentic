import streamlit as st

from frontend.api import APIError, request


def api_token() -> str:
    return st.session_state.get("access_token", "")


def show_error(error: APIError) -> None:
    st.error(f"{error} (HTTP {error.status_code})" if error.status_code else str(error))


def page_header(title: str) -> None:
    st.title(title)
    st.caption(f"Signed in as {st.session_state.get('user', {}).get('email', '')} · "
               f"{st.session_state.get('user', {}).get('role', '')}")
    if st.sidebar.button("Log out", key=f"logout-{title}"):
        st.session_state.pop("access_token", None)
        st.session_state.pop("user", None)
        st.rerun()
