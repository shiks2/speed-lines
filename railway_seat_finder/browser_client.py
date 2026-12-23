import json
import time
import uuid
from typing import Any
from playwright.sync_api import sync_playwright, Browser, Page, Playwright

from .clock import StandDownError, TrustedClock, stand_down_message
from .constants import HOME_URL


class RailwayApiError(RuntimeError):
    """Raised when the upstream API returns an HTTP or JSON-level error."""


class RateLimitError(RailwayApiError):
    """Raised when the upstream service throttles or blocks requests (HTTP 403/429)."""


class BrowserClient:
    """Manages Playwright lifecycle and executes fetch() inside the browser context."""

    def __init__(
        self,
        headless: bool = False,
        timeout_ms: int = 15_000,
        clock: TrustedClock | None = None,
    ) -> None:
        self._headless = headless
        self._timeout_ms = timeout_ms
        self._clock = clock or TrustedClock()
        self._pw: Playwright | None = None
        self._browser: Browser | None = None
        self._page: Page | None = None

    def __enter__(self) -> "BrowserClient":
        self._pw = sync_playwright().start()
        self._browser = self._pw.firefox.launch(headless=self._headless)
        self._page = self._browser.new_page()
        if not self._clock.synced:
            self._clock.sync()
        if not self._clock.in_stand_down_window():
            self.refresh_session()
        return self

    def _guard_stand_down(self) -> None:
        if self._clock.in_stand_down_window():
            raise StandDownError(stand_down_message())

    def refresh_session(self) -> None:
        if not self._page:
            raise RuntimeError("BrowserClient must be used inside a 'with' block.")
        self._guard_stand_down()
        self._page.goto(HOME_URL, wait_until="domcontentloaded", timeout=30_000)
        time.sleep(3)  # Allow Akamai scripts to settle cookies

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        if self._browser:
            self._browser.close()
        if self._pw:
            self._pw.stop()

    @staticmethod
    def _make_greq() -> str:
        return f"{int(time.time() * 1000)}:{uuid.uuid4()}"

    def _eval_fetch(
        self, url: str, method: str = "GET", payload: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        if not self._page:
            raise RuntimeError("BrowserClient must be used inside a 'with' block.")
        return self._page.evaluate(
            """async ({ url, method, payload, greq, timeoutMs }) => {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), timeoutMs);
                try {
                    const headers = {
                        "Accept": "application/json, text/plain, */*",
                        "Content-Language": "en",
                        "bmirak": "webbm",
                        "greq": greq
                    };
                    const opts = { method, headers, credentials: "include", signal: controller.signal };
                    if (payload) {
                        headers["Content-Type"] = "application/json; charset=utf-8";
                        opts.body = JSON.stringify(payload);
                    }
                    const r = await fetch(url, opts);
                    const text = await r.text();
                    return { ok: r.ok, status: r.status, text };
                } finally {
                    clearTimeout(timer);
                }
            }""",
            {
                "url": url,
                "method": method,
                "payload": payload,
                "greq": self._make_greq(),
                "timeoutMs": self._timeout_ms,
            },
        )

    def fetch_json(
        self, url: str, method: str = "GET", payload: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        self._guard_stand_down()
        for attempt in range(2):
            res = self._eval_fetch(url, method=method, payload=payload)
            status = int(res["status"])
            if status in (403, 429):
                raise RateLimitError(f"HTTP {status} (rate-limited/blocked) on {url}")

            try:
                data = json.loads(res["text"])
            except json.JSONDecodeError as exc:
                if attempt == 0:
                    self.refresh_session()
                    continue
                raise RailwayApiError(f"Non-JSON response (HTTP {status}) on {url}") from exc

            if status == 401 and attempt == 0:
                self.refresh_session()
                continue
            if not res["ok"]:
                raise RailwayApiError(f"HTTP {status} on {url}")
            if isinstance(data, dict) and data.get("errorMessage"):
                raise RailwayApiError(str(data["errorMessage"]))
            return data

        raise RailwayApiError(f"Request failed after session refresh on {url}")