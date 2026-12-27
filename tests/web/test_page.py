#!/usr/bin/env python3
"""Drive the browser demo with Playwright.

    python tests/web/test_page.py build/web
"""

from __future__ import annotations

import functools
import http.server
import re
import sys
import threading
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

SITE = Path(sys.argv.pop(1) if len(sys.argv) > 1 else "build/web").resolve()


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args) -> None:
        pass


class PageTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        handler = functools.partial(QuietHandler, directory=str(SITE))
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.server.server_address[1]}/"
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def open(self, **options) -> None:
        # With reduced motion the flow does not start by itself, so the book
        # stays still while the test looks at it.
        options.setdefault("reduced_motion", "reduce")
        self.page = self.browser.new_page(**options)
        self.errors: list[str] = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.goto(self.url)
        self.page.wait_for_selector("#send:enabled")

    def tearDown(self) -> None:
        self.page.close()
        self.assertEqual(self.errors, [])

    def text(self, selector: str) -> str:
        return self.page.inner_text(selector)

    def best(self, side: str) -> int:
        rows = self.page.locator(f"#{side} .price")
        return int((rows.last if side == "asks" else rows.first).inner_text())

    def send(self, side: int, quantity: int, price: int | None = None) -> str:
        kind = "market" if price is None else "limit"
        self.page.check(f'input[name="side"][value="{side}"]', force=True)
        self.page.check(f'input[name="type"][value="{kind}"]', force=True)
        if price is not None:
            self.page.fill("#price", str(price))
        self.page.fill("#quantity", str(quantity))
        self.page.click("#send")
        return self.text("#answer")

    def test_book_is_not_crossed(self) -> None:
        self.open()
        self.assertLess(self.best("bids"), self.best("asks"))
        self.assertIn("event 400", self.text("#book-size"))

    def test_resting_order_waits_behind_the_others(self) -> None:
        self.open()
        price = self.best("bids")
        self.assertRegex(self.send(0, 10, price), r"waits at \d+, with \d+ orders? ahead")
        self.assertEqual(self.page.locator("#bids .own").count(), 1)
        better = price + 1
        if better < self.best("asks"):
            self.assertIn("first in the queue", self.send(0, 10, better))

    def test_crossing_order_trades_at_the_resting_price(self) -> None:
        self.open()
        ask = self.best("asks")
        answer = self.send(0, 1, ask + 500)
        self.assertRegex(answer, rf"traded 1 of 1 at {ask}, against 1 order")
        self.assertEqual(self.page.locator("#tape tr").first.locator("td").first.inner_text(), str(ask))

    def test_order_can_be_cancelled(self) -> None:
        self.open()
        self.send(1, 5, self.best("asks") + 3)
        self.page.click("#mine button")
        self.assertRegex(self.text("#answer"), r"Order #\d+ cancelled")
        self.assertEqual(self.page.locator("#mine li").count(), 0)

    def test_bad_quantity_is_explained(self) -> None:
        self.open()
        self.assertIn("whole number", self.send(0, 0, 100))

    def test_sweeping_the_book_leaves_one_side_empty(self) -> None:
        self.open()
        self.assertIn("left unfilled", self.send(0, 1_000_000))
        self.assertEqual(self.text("#spread"), "One side is empty")

    def test_same_seed_gives_the_same_book(self) -> None:
        self.open()
        first = self.text("#bids")
        self.page.click("#step")
        self.page.click("#reset")
        self.assertEqual(self.text("#bids"), first)

    def test_flow_starts_and_pauses(self) -> None:
        self.open(reduced_motion="no-preference")
        self.page.wait_for_function(
            "Number(document.getElementById('book-size').textContent.match(/event (\\d+)/)[1]) > 405")
        self.page.click("#play")
        self.assertEqual(self.text("#play"), "Start the flow")

    def test_benchmark_reports_three_books(self) -> None:
        self.open()
        self.page.click("#bench")
        self.page.wait_for_selector(".bar-row", timeout=60_000)
        self.assertEqual(self.page.locator(".bar-row").count(), 3)
        self.assertTrue(re.search(r"PoolBook\s+\d+ ns/event", self.text("#bars")))

    def test_no_horizontal_scroll_on_a_phone(self) -> None:
        self.open(viewport={"width": 375, "height": 800})
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))


if __name__ == "__main__":
    unittest.main()
