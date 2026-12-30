"""Infraestrutura preparada para futura integração com o IXC.

Não faz chamadas externas nem altera saldos até que os endpoints, autenticação,
identificadores e semântica dos eventos sejam confirmados pelo TI/fornecedor IXC.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS ixc_integration_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual','hybrid','automatic')),
    api_base_url TEXT NOT NULL DEFAULT '',
    auth_type TEXT NOT NULL DEFAULT 'pending',
    last_sync_at TEXT,
    last_error TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO ixc_integration_config(id) VALUES (1);

CREATE TABLE IF NOT EXISTS ixc_product_map (
    local_product_id TEXT PRIMARY KEY,
    ixc_product_id TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    mapping_source TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ixc_event_inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    external_event_id TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    external_reference TEXT,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','processed','error','ignored')),
    attempts INTEGER NOT NULL DEFAULT 0,
    received_at TEXT NOT NULL,
    processed_at TEXT,
    last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_ixc_inbox_status_received ON ixc_event_inbox(status, received_at);

CREATE TABLE IF NOT EXISTS ixc_sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    idempotency_key TEXT NOT NULL UNIQUE,
    event_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('ixc_to_fixtell','fixtell_to_ixc')),
    operation_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','synced','error','cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_ixc_queue_status_next ON ixc_sync_queue(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS ixc_sync_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL,
    operation_type TEXT NOT NULL,
    local_product_id TEXT,
    ixc_product_id TEXT,
    quantity REAL,
    physical_before REAL,
    physical_after REAL,
    ixc_before REAL,
    ixc_after REAL,
    source TEXT NOT NULL,
    actor TEXT,
    result TEXT NOT NULL,
    details TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ixc_audit_created ON ixc_sync_audit(created_at);
"""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def initialize_ixc_schema(con: sqlite3.Connection) -> None:
    """Cria apenas tabelas auxiliares; não modifica app_state nem saldos existentes."""
    con.executescript(SCHEMA)
    con.commit()


def register_incoming_event(
    con: sqlite3.Connection,
    *,
    event_id: str,
    event_type: str,
    payload: dict[str, Any],
    external_reference: str | None = None,
) -> tuple[bool, int | None]:
    """Registra evento recebido uma única vez. False indica evento duplicado."""
    if not event_id or not event_type:
        raise ValueError("O evento precisa de identificador e tipo.")
    try:
        cur = con.execute(
            "INSERT INTO ixc_event_inbox(external_event_id,event_type,external_reference,payload_json,received_at) VALUES(?,?,?,?,?)",
            (str(event_id), str(event_type), external_reference, json.dumps(payload, ensure_ascii=False), utc_now()),
        )
        return True, int(cur.lastrowid)
    except sqlite3.IntegrityError:
        row = con.execute("SELECT id FROM ixc_event_inbox WHERE external_event_id=?", (str(event_id),)).fetchone()
        return False, int(row[0]) if row else None


def enqueue_sync(
    con: sqlite3.Connection,
    *,
    idempotency_key: str,
    event_id: str,
    direction: str,
    operation_type: str,
    payload: dict[str, Any],
) -> bool:
    """Adiciona operação à fila sem permitir duplicidade da mesma chave."""
    now = utc_now()
    try:
        con.execute(
            "INSERT INTO ixc_sync_queue(idempotency_key,event_id,direction,operation_type,payload_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            (idempotency_key, event_id, direction, operation_type, json.dumps(payload, ensure_ascii=False), now, now),
        )
        return True
    except sqlite3.IntegrityError:
        return False
