import logging
from typing import Any
from .browser_client import BrowserClient
from .constants import AVAILABILITY_URL_TEMPLATE, SCHEDULE_URL_TEMPLATE, TRAINS_URL
from .models import StationStop

logger = logging.getLogger(__name__)


class RailwayApiClient:
    """Thin wrapper over the railway seat-search API endpoints."""

    def __init__(self, client: BrowserClient) -> None:
        self._client = client

    def get_trains(self, src: str, dest: str, date: str, quota: str) -> list[dict[str, Any]]:
        url = TRAINS_URL
        payload = {
            "concessionBooking": False,
            "currentBooking": "false",
            "destStn": dest,
            "flexiFlag": False,
            "ftBooking": False,
            "handicapFlag": False,
            "jrnyClass": "",
            "jrnyDate": date,
            "loyaltyRedemptionBooking": False,
            "quotaCode": quota,
            "srcStn": src,
            "ticketType": "E",
        }
        data = self._client.fetch_json(url, method="POST", payload=payload)
        return data.get("trainBtwnStnsList") or []

    def get_schedule(self, train_no: str, date: str, from_stn: str) -> list[StationStop]:
        url = SCHEDULE_URL_TEMPLATE.format(train_no=train_no, date=date, from_stn=from_stn)
        data = self._client.fetch_json(url, method="GET")
        raw_stops = data.get("stationList") or []

        stops: list[StationStop] = []
        for s in raw_stops:
            try:
                stops.append(
                    StationStop(
                        code=str(s["stationCode"]),
                        name=str(s.get("stationName", "")),
                        distance=int(float(s["distance"])),
                        day_count=int(float(s["dayCount"])),
                        boarding_disabled=str(s.get("boardingDisabled", "false")).lower() == "true",
                        active=s.get("status") == "ACTIVE",
                    )
                )
            except (KeyError, TypeError, ValueError) as exc:
                logger.warning("Skipping malformed stop in %s schedule: %s (%s)", train_no, s, exc)
        return stops

    def check_availability(
        self,
        train_no: str,
        date: str,
        from_stn: str,
        to_stn: str,
        travel_class: str,
        quota: str,
    ) -> dict[str, Any]:
        url = AVAILABILITY_URL_TEMPLATE.format(
            train_no=train_no,
            date=date,
            from_stn=from_stn,
            to_stn=to_stn,
            travel_class=travel_class,
            quota=quota,
        )
        payload = {
            "classCode": travel_class,
            "concessionBooking": False,
            "fromStnCode": from_stn,
            "ftBooking": False,
            "isLogedinReq": False,
            "journeyDate": date,
            "loyaltyRedemptionBooking": False,
            "moreThanOneDay": True,
            "paymentFlag": "N",
            "quotaCode": quota,
            "returnJourney": False,
            "ticketType": "E",
            "toStnCode": to_stn,
            "trainNumber": train_no,
        }
        return self._client.fetch_json(url, method="POST", payload=payload)