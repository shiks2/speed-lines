"""Trusted wall clock used to stand down during peak railway booking windows.

The device clock cannot be trusted here: a wrong (or deliberately changed) system
time would push portal requests straight into the tatkal release window. Time is
therefore taken from NTP first, then from an HTTP `Date` header, and only falls
back to the device clock when the network offers no trusted source.
"""

from __future__ import annotations

import email.utils
import logging
import socket
import struct
import time
import urllib.request
from datetime import datetime, time as dt_time, timedelta, timezone

logger = logging.getLogger(__name__)

IST = timezone(timedelta(hours=5, minutes=30), "IST")
STAND_DOWN_START = dt_time(9, 45)
STAND_DOWN_END = dt_time(11, 30)
STAND_DOWN_LABEL = "09:45-11:30 IST"
STAND_DOWN_RESUME_LABEL = "11:30 IST"

NTP_SERVERS = ("pool.ntp.org", "time.google.com", "ntp.arin.net")
HTTP_TIME_URLS = ("https://www.google.com/generate_204", "https://www.cloudflare.com/cdn-cgi/trace")

_NTP_EPOCH_DELTA = 2208988800  # seconds between 1900-01-01 and 1970-01-01


class StandDownError(RuntimeError):
    """Raised when requests are refused because the peak booking window is active."""


def stand_down_message() -> str:
    return (
        f"Standing down during the peak booking window ({STAND_DOWN_LABEL}); "
        "no requests are sent to the portal."
    )


def is_stand_down(now_ist: datetime) -> bool:
    """True when `now_ist` falls inside the stand-down window."""
    return STAND_DOWN_START <= now_ist.time() <= STAND_DOWN_END


def _ntp_offset(server: str, timeout: float = 2.0) -> float | None:
    """Return server_time - device_time in seconds using SNTP (RFC 4330 client mode)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.settimeout(timeout)
            sock.sendto(b"\x1b" + 47 * b"\x00", (server, 123))
            data, _ = sock.recvfrom(48)
    except OSError:
        return None
    if len(data) < 48:
        return None
    seconds = struct.unpack("!I", data[40:44])[0]
    fraction = struct.unpack("!I", data[44:48])[0]
    if seconds == 0:
        return None
    unix_time = seconds + fraction / 2**32 - _NTP_EPOCH_DELTA
    return unix_time - time.time()


def _http_offset(url: str, timeout: float = 3.0) -> float | None:
    """Return server_time - device_time in seconds using the HTTP `Date` header."""
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "speed-lines/0.1"})
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw_date = response.headers.get("Date")
    except Exception:
        return None
    if not raw_date:
        return None
    parsed = email.utils.parsedate_to_datetime(raw_date)
    if parsed is None:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp() - time.time()


class TrustedClock:
    """Wall clock backed by NTP (or an HTTP `Date` header), with a device-clock fallback."""

    def __init__(self, resync_sec: float = 600.0) -> None:
        self._resync_sec = resync_sec
        self._offset = 0.0
        self._synced_at = 0.0
        self._source = "device"

    @property
    def source(self) -> str:
        return self._source

    @property
    def synced(self) -> bool:
        return self._synced_at > 0

    def sync(self) -> str:
        """Refresh the trusted offset. Returns the source that was used."""
        for server in NTP_SERVERS:
            offset = _ntp_offset(server)
            if offset is not None:
                self._offset = offset
                self._source = f"ntp:{server}"
                self._synced_at = time.monotonic()
                return self._source
        for url in HTTP_TIME_URLS:
            offset = _http_offset(url)
            if offset is not None:
                self._offset = offset
                self._source = f"http:{url}"
                self._synced_at = time.monotonic()
                return self._source
        logger.warning("No trusted time source reachable; falling back to the device clock.")
        self._offset = 0.0
        self._source = "device"
        self._synced_at = time.monotonic()
        return self._source

    def now_utc(self) -> datetime:
        if time.monotonic() - self._synced_at > self._resync_sec:
            self.sync()
        return datetime.now(timezone.utc) + timedelta(seconds=self._offset)

    def now_ist(self) -> datetime:
        return self.now_utc().astimezone(IST)

    def in_stand_down_window(self) -> bool:
        return is_stand_down(self.now_ist())
