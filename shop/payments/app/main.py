"""Payments service of the test shop.

A fake bank: about 95% of payments are approved, about 5% are declined.
Every payment has an idempotency key. If the same key comes again, nobody is
charged twice: the service returns the result of the first payment.
"""

import asyncio
import os
import random
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import db, metrics
from .version import VERSION

DECLINE_RATE = float(os.environ.get("DECLINE_RATE", "0.05"))
START_TIME = time.monotonic()

# Chaos: extra delay for every request (failure #1 "payments is slow").
# It lives only in memory, so a restart of the service removes it.
chaos = {"delay_seconds": 0}


@asynccontextmanager
async def lifespan(app):
    db.init_db()
    yield


app = FastAPI(title="payments", lifespan=lifespan)


@app.middleware("http")
async def slow_down(request: Request, call_next):
    # /chaos itself is never slowed down, so the failure can always be turned off.
    if chaos["delay_seconds"] > 0 and not request.url.path.startswith("/chaos"):
        await asyncio.sleep(chaos["delay_seconds"])
    return await call_next(request)


# Counts every answer. Added AFTER slow_down on purpose: in FastAPI the middleware added
# last is the outer one, so the count sees the whole time, also the 10 s chaos delay.
app.middleware("http")(metrics.count_requests)

# For Prometheus. Not shown in the API docs (/docs).
app.get("/metrics", include_in_schema=False)(metrics.metrics_endpoint)


class PayRequest(BaseModel):
    orderId: str = Field(min_length=1)
    amount: int = Field(gt=0, description="Price in cents, a whole number")
    idempotencyKey: str = Field(min_length=1)


def to_response(row, replayed):
    return {
        "orderId": row["order_id"],
        "amount": row["amount"],
        "status": row["status"],  # "approved" or "declined"
        "idempotencyKey": row["idempotency_key"],
        "createdAt": row["created_at"],
        "replayed": replayed,  # True = this key was used before, nothing new was charged
    }


@app.get("/health")
def health():
    db_up = db.is_db_up()
    body = {
        "service": "payments",
        "version": VERSION,
        "status": "ok" if db_up else "degraded",
        "checks": {"sqlite": "up" if db_up else "down"},
        "uptimeSeconds": round(time.monotonic() - START_TIME),
    }
    return JSONResponse(body, status_code=200 if db_up else 503)


@app.post("/pay")
def pay(req: PayRequest):
    # Used key: return the first result, do not charge again.
    old = db.find_by_key(req.idempotencyKey)
    if old:
        return answer_for_old(old, req)

    status = "declined" if random.random() < DECLINE_RATE else "approved"
    created_at = datetime.now(timezone.utc).isoformat()
    saved = db.save_if_new(req.idempotencyKey, req.orderId, req.amount, status, created_at)

    if not saved:
        # Two requests with the same key came at the same moment and the other one won.
        return answer_for_old(db.find_by_key(req.idempotencyKey), req)

    row = {
        "idempotency_key": req.idempotencyKey,
        "order_id": req.orderId,
        "amount": req.amount,
        "status": status,
        "created_at": created_at,
    }
    metrics.count_payment(status)  # "approved" or "declined"
    return to_response(row, replayed=False)


def answer_for_old(old, req):
    # Same key but a different order or amount is a bug in the caller, not a repeat.
    if old["order_id"] != req.orderId or old["amount"] != req.amount:
        return JSONResponse(
            {"error": "idempotencyKey was already used for a different payment"},
            status_code=409,
        )
    metrics.count_payment("replayed")
    return to_response(old, replayed=True)


class SlowRequest(BaseModel):
    seconds: float = Field(default=10, gt=0, le=60)


@app.post("/chaos/slow")
def chaos_slow(req: SlowRequest | None = None):
    chaos["delay_seconds"] = req.seconds if req else 10
    return {"chaos": "slow", "delaySeconds": chaos["delay_seconds"]}


@app.post("/chaos/reset")
def chaos_reset():
    chaos["delay_seconds"] = 0
    return {"chaos": "off"}
