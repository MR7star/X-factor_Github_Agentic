import streamlit as st

from frontend.api import APIError, request
from frontend.ui import api_token, page_header, show_error

page_header("Enterprise explorer")
role = st.session_state.get("user", {}).get("role")
for label, endpoint in (("My account", "/api/v1/resources/me"), ("Orders", "/api/v1/resources/orders"),
                        ("Payments", "/api/v1/resources/payments"), ("Refunds", "/api/v1/resources/refunds"),
                        ("Replacements", "/api/v1/resources/replacements"), ("Products", "/api/v1/resources/products"),
                        ("Inventory", "/api/v1/resources/inventory"), ("Warehouses", "/api/v1/resources/warehouses")):
    if endpoint == "/api/v1/resources/me" and role != "CUSTOMER":
        continue
    if endpoint.rsplit("/", 1)[-1] in {"products", "inventory", "warehouses"} and role != "ADMIN":
        continue
    with st.expander(label):
        try:
            st.json(request(endpoint, token=api_token()))
        except APIError as exc:
            show_error(exc)
