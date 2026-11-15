import os
import sys
from unittest.mock import MagicMock

import pytest

# Tes tidak boleh memakai .env asli / layanan sungguhan: semua DB & MQTT di-mock.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ["ENABLE_TEST_ENDPOINT"] = "false"

import main  # noqa: E402


class FakeCursor:
    def __init__(self, db):
        self.db = db

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.db.executed.append((" ".join(sql.split()), params))

    def fetchall(self):
        return [dict(r) for r in self.db.rows]

    def fetchone(self):
        return {"1": 1}


class FakeConn:
    def __init__(self, db):
        self.db = db

    def cursor(self):
        return FakeCursor(self.db)

    def commit(self):
        self.db.commits += 1

    def close(self):
        self.db.closed += 1


class FakeDB:
    def __init__(self):
        self.executed = []
        self.rows = []
        self.commits = 0
        self.closed = 0
        self.fail = False

    def connect(self):
        if self.fail:
            raise main.pymysql.err.OperationalError(
                2003, "Can't connect to MySQL server on 'secret-host'"
            )
        return FakeConn(self)

    @property
    def inserts(self):
        return [e for e in self.executed if e[0].startswith("INSERT")]


@pytest.fixture
def fake_db(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(main, "get_db_connection", db.connect)
    return db


@pytest.fixture
def fake_mqtt(monkeypatch):
    client = MagicMock()
    monkeypatch.setattr(main, "create_mqtt_client", lambda: client)
    return client


@pytest.fixture
def client(fake_db, fake_mqtt):
    from fastapi.testclient import TestClient

    with TestClient(main.app) as c:
        yield c
