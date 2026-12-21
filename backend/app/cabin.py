"""Duffel sandbox only. No passenger data or payment credentials accepted."""
import os
import json
import re
import time
from datetime import date
from decimal import Decimal
from threading import Lock
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter(prefix="/cabin")
lock = Lock()
recent = []
submitted = {}


class Search(BaseModel):
    origin: str = Field(pattern=r"^[A-Z]{3}$")
    destination: str = Field(pattern=r"^[A-Z]{3}$")
    departure: date


class Offer(BaseModel):
    offer: str = Field(pattern=r"^off_[a-zA-Z0-9]{5,80}$")


class Order(Offer):
    seat: str = Field(pattern=r"^([1-9]|[12][0-9]|30)[A-F]$")
    amount: Decimal = Field(gt=0)
    currency: str = Field(pattern=r"^[A-Z]{3}$")


def api(path, body=None):
    if os.getenv("RENDER") and os.getenv("WORLDOS_ENABLE_DUFFEL_SANDBOX") != "true":
        raise HTTPException(503, "Test booking is disabled on this deployment.")
    token = os.getenv("DUFFEL_ACCESS_TOKEN", "")
    if not token.startswith("duffel_test_"):
        raise HTTPException(503, "Duffel test access is not configured.")
    with lock:
        now = time.monotonic()
        recent[:] = [t for t in recent if now-t < 60]
        if len(recent) >= 24:
            raise HTTPException(429, "Please wait a minute before retrying.")
        recent.append(now)
    req = Request("https://api.duffel.com/air/" + path,
                  data=json.dumps({"data": body}).encode() if body else None,
                  headers={"Authorization": "Bearer " + token, "Duffel-Version": "v2",
                           "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urlopen(req, timeout=28) as response:
            return json.load(response)["data"]
    except HTTPError as exc:
        raise HTTPException(502, f"Duffel test request declined ({exc.code}). Search again.") from None
    except (OSError, ValueError, KeyError):
        raise HTTPException(502, "Duffel response unavailable. Check order status before retrying.") from None


def valid(o):
    return (o.get("live_mode") is False and len(o["slices"]) == 1
            and len(o["slices"][0]["segments"]) == 1 and len(o["passengers"]) == 1)


@router.post("/search")
def search(q: Search):
    if q.origin == q.destination or q.departure < date.today():
        raise HTTPException(422, "Check airports and departure date.")
    data = api("offer_requests?return_offers=true", {
        "slices": [{"origin": q.origin, "destination": q.destination,
                    "departure_date": q.departure.isoformat()}],
        "passengers": [{"type": "adult"}], "cabin_class": "economy", "max_connections": 0})
    results = []
    for offer in data["offers"]:
        if valid(offer):
            seg = offer["slices"][0]["segments"][0]
            results.append({"id": offer["id"], "airline": seg["operating_carrier"]["name"],
                            "departure": seg["departing_at"], "price": offer["total_amount"],
                            "currency": offer["total_currency"],
                            "aircraft": (seg.get("aircraft") or {}).get("name")})
    return results[:15]


def quote(key):
    o = api("offers/" + key)
    if not valid(o):
        raise HTTPException(409, "Unsupported offer.")
    passenger = o["passengers"][0]["id"]
    choices = {}
    for deck in api("seat_maps?offer_id=" + key):
        for cabin in deck["cabins"]:
            for row in cabin["rows"]:
                for section in row["sections"]:
                    for e in section["elements"]:
                        if e["type"] != "seat" or not re.fullmatch(r"([1-9]|[12][0-9]|30)[A-F]", e["designator"]):
                            continue
                        for svc in e.get("available_services", []):
                            if svc["passenger_id"] == passenger and svc["total_currency"] == o["total_currency"]:
                                choices[e["designator"]] = (svc["id"], str(Decimal(o["total_amount"])+Decimal(svc["total_amount"])))
    return o, choices


@router.post("/seats")
def seats(q: Offer):
    o, choices = quote(q.offer)
    return {"currency": o["total_currency"], "totals": {k: v[1] for k,v in choices.items()}}


@router.post("/test-order")
def order(q: Order):
    o, choices = quote(q.offer)
    if q.seat not in choices or Decimal(choices[q.seat][1]) != q.amount or q.currency != o["total_currency"]:
        raise HTTPException(409, "Seat or price changed. Refresh the offer.")
    with lock:
        now = time.monotonic()
        for k in list(submitted):
            if now-submitted[k] > 3600:
                del submitted[k]
        if q.offer in submitted:
            raise HTTPException(409, "Already submitted. Check Duffel test orders.")
        submitted[q.offer] = now
    service, total = choices[q.seat]
    result = api("orders", {"type": "instant", "selected_offers": [q.offer],
        "passengers": [{"id": o["passengers"][0]["id"], "given_name": "Alex", "family_name": "Example",
                        "title": "mr", "gender": "m", "born_on": "1990-01-01",
                        "email": "alex@example.com", "phone_number": "+12025550143"}],
        "services": [{"id": service, "quantity": 1}],
        "payments": [{"type": "balance", "currency": q.currency, "amount": total}]})
    return {"test_order": result["id"]}
