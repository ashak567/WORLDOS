from unittest import TestCase
from unittest.mock import patch
from fastapi import HTTPException
from app import cabin


class SandboxTests(TestCase):
    def test_reject_live_token(self):
        with patch.dict("os.environ", DUFFEL_ACCESS_TOKEN="duffel_live_invalid"):
            with self.assertRaises(HTTPException) as err:
                cabin.api("orders")
            self.assertEqual(err.exception.status_code, 503)

    def test_price_and_duplicate_guards(self):
        offer = dict(live_mode=False, slices=[dict(segments=[{}])], passengers=[dict(id="pas")],
                     total_amount="30.00", total_currency="USD")
        element = dict(type="seat", designator="6C", available_services=[
            dict(id="svc", passenger_id="pas", total_amount="4.50", total_currency="USD")])
        maps = [dict(cabins=[dict(rows=[dict(sections=[dict(elements=[element])])])])]
        orders = []

        def fixture(path, body=None):
            if path == "orders":
                orders.append(body)
                return {"id": "test_fixture"}
            return maps if path.startswith("seat_maps") else offer

        with patch.object(cabin, "api", fixture), patch.object(cabin, "submitted", {}):
            q = cabin.Order(offer="off_example", seat="6C", currency="USD", amount="34.50")
            self.assertEqual(cabin.seats(q)["totals"], {"6C": "34.50"})
            with self.assertRaises(HTTPException):
                cabin.order(q.model_copy(update={"amount": 11}))
            self.assertEqual(cabin.order(q)["test_order"], "test_fixture")
            with self.assertRaises(HTTPException):
                cabin.order(q)
            self.assertEqual(len(orders), 1)
            self.assertEqual(orders[0]["services"][0]["id"], "svc")
