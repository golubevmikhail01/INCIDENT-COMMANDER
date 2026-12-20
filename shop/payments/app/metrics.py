"""Metrics for Prometheus: GET /metrics shows them as text.

Names and labels follow docs/metrics.md and are the same as in orders and
inventory (Node.js). From outside, nobody should see that this is Python.

One difference from Node.js: the Python library has no "default labels",
so service="payments" is written in every metric by hand.
"""

import time

from fastapi import Request
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    Counter,
    Gauge,
    Histogram,
    disable_created_metrics,
    generate_latest,
)
from fastapi.responses import Response

from . import db
from .version import VERSION

SERVICE = "payments"

# The Python library adds an extra "_created" series to every counter and histogram.
# The Node.js library does not, so we turn it off to look the same.
disable_created_metrics()

# Normal answers take about 20 ms. Failure #1: orders waits 5 s, payments 10 s.
BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 7.5, 10, 15]

http_requests = Counter(
    "http_requests_total",
    "HTTP requests, by result",
    ["service", "version", "method", "route", "status"],
)

http_duration = Histogram(
    "http_request_duration_seconds",
    "How long the answers took, in seconds",
    ["service", "version", "method", "route"],
    buckets=BUCKETS,
)

# Always 1. The label says which version runs.
app_info = Gauge("app_info", "Running version of the service (the value is always 1)", ["service", "version"])
app_info.labels(SERVICE, VERSION).set(1)

# Read at the moment Prometheus asks (like collect() in Node.js): the same check as /health.
dependency_up = Gauge("dependency_up", "Is the own database reachable (1) or not (0)", ["service", "dependency"])
dependency_up.labels(SERVICE, "sqlite").set_function(lambda: 1 if db.is_db_up() else 0)

# Payments by result: approved, declined, replayed (the same key again, nothing charged).
payments_total = Counter("payments_total", "Payments by result", ["service", "result"])

CLIENT_CLOSED_REQUEST = 499

# These calls are not counted: Prometheus and Docker call them all the time.
NOT_COUNTED = {"/metrics", "/health"}


def count_payment(result):
    payments_total.labels(SERVICE, result).inc()


async def count_requests(request: Request, call_next):
    """Middleware: one count and one duration for every answer.

    It must be the OUTER middleware (added after slow_down in main.py),
    otherwise it would not see the 10 s chaos delay of failure #1.
    """
    if request.url.path in NOT_COUNTED:
        return await call_next(request)

    start = time.perf_counter()
    status = 500  # stays 500 if the endpoint crashes
    try:
        response = await call_next(request)
        status = response.status_code
        # The caller gave up before the answer (orders waits only 5 s, failure #1 sleeps 10 s).
        # FastAPI then cannot read the body and makes a 400 that nobody receives.
        # Count it as 499 "client closed request" (nginx uses the same code), not as a bad request.
        if await request.is_disconnected():
            status = CLIENT_CLOSED_REQUEST
        return response
    finally:
        # After the request FastAPI knows the route: the template, like "/pay".
        route = request.scope.get("route")
        labels = (SERVICE, VERSION, request.method, route.path if route else "other")
        http_duration.labels(*labels).observe(time.perf_counter() - start)
        http_requests.labels(*labels, str(status)).inc()


def metrics_endpoint():
    """GET /metrics"""
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
