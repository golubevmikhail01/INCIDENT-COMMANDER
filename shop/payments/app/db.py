"""SQLite storage for payments.

One table. The idempotency key is the primary key, so the database itself
makes sure one key can never be saved twice.
"""

import os
import sqlite3
from contextlib import closing

DB_PATH = os.environ.get("DB_PATH", "payments.sqlite")


def connect():
    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row  # rows behave like dicts
    return closing(conn)  # "with connect() as conn" closes the connection at the end


def init_db():
    folder = os.path.dirname(DB_PATH)
    if folder:
        os.makedirs(folder, exist_ok=True)
    with connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS payments (
                idempotency_key TEXT PRIMARY KEY,
                order_id        TEXT    NOT NULL,
                amount          INTEGER NOT NULL,
                status          TEXT    NOT NULL,
                created_at      TEXT    NOT NULL
            )
            """
        )
        conn.commit()


def save_if_new(key, order_id, amount, status, created_at):
    """Save a payment. Returns True if it was saved, False if the key was already used."""
    with connect() as conn:
        cursor = conn.execute(
            """
            INSERT INTO payments (idempotency_key, order_id, amount, status, created_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (idempotency_key) DO NOTHING
            """,
            (key, order_id, amount, status, created_at),
        )
        conn.commit()
        return cursor.rowcount == 1


def find_by_key(key):
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM payments WHERE idempotency_key = ?", (key,)
        ).fetchone()
        return dict(row) if row else None


def is_db_up():
    try:
        with connect() as conn:
            conn.execute("SELECT 1")
        return True
    except sqlite3.Error:
        return False
