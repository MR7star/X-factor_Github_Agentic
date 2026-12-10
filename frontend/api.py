"""Small HTTP-only client shared by all Streamlit pages."""
import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


class APIError(RuntimeError):
    def __init__(self, message: str, status_code: int | None = None):
        self.status_code = status_code
        super().__init__(message)


def request(path: str, *, token: str | None = None, method: str = "GET", body=None,
            extra_headers: dict[str, str] | None = None):
    base = os.getenv("API_BASE_URL", "http://127.0.0.1:8000").rstrip("/")
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra_headers:
        headers.update(extra_headers)
    req = Request(f"{base}{path}", data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=15) as response:
            payload = response.read()
            return json.loads(payload) if payload else None
    except HTTPError as exc:
        try:
            detail = json.loads(exc.read()).get("detail", "Request failed.")
        except (ValueError, AttributeError):
            detail = "Request failed."
        raise APIError(str(detail), exc.code) from None
    except (URLError, TimeoutError, OSError):
        raise APIError("The application API is unavailable.") from None
