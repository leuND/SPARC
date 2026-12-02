from datetime import datetime, timezone

import pytest

import main
from tests.conftest import FakeCursor


class _RC:
    def __init__(self, failure=False):
        self.is_failure = failure

    def __str__(self):
        return "rc"


class _SubClient:
    def __init__(self):
        self.topics = []

    def subscribe(self, topic, qos=0):
        self.topics.append(topic)


# --- health check ---------------------------------------------------------
def test_health_reports_status(client, fake_db):
    r = client.get("/")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "online"
    assert body["db_ok"] is True
    assert body["mqtt_connected"] is False
    assert ("SELECT 1", None) in fake_db.executed


def test_health_db_down_no_leak(client, fake_db):
    fake_db.fail = True
    r = client.get("/")
    assert r.status_code == 200
    assert r.json()["db_ok"] is False
    assert "secret-host" not in r.text


def test_health_mqtt_connected_flag(client):
    main.on_connect(_SubClient(), None, None, _RC())
    assert client.get("/").json()["mqtt_connected"] is True
    main.on_disconnect(None, None, None, _RC())
    assert client.get("/").json()["mqtt_connected"] is False


def test_on_connect_failure_not_connected():
    sub = _SubClient()
    main.on_connect(sub, None, None, _RC(failure=True))
    assert main.mqtt_state["connected"] is False
    assert sub.topics == []


def test_on_connect_resubscribes_every_time():
    sub = _SubClient()
    main.on_connect(sub, None, None, _RC())
    main.on_disconnect(None, None, None, _RC())
    main.on_connect(sub, None, None, _RC())
    assert sub.topics == [main.MQTT_TOPIC, main.MQTT_TOPIC]
    main.on_disconnect(None, None, None, _RC())


# --- MQTT setup -----------------------------------------------------------
def test_lifespan_uses_non_blocking_connect(client, fake_mqtt):
    fake_mqtt.connect_async.assert_called_once()
    fake_mqtt.loop_start.assert_called_once()
    fake_mqtt.connect.assert_not_called()


def test_create_mqtt_client_config(monkeypatch):
    monkeypatch.setattr(main, "MQTT_USERNAME", "test-user")
    monkeypatch.setattr(main, "MQTT_PASSWORD", "test-password")
    c = main.create_mqtt_client()
    assert c._client_id.decode().startswith("sparc-backend-")
    assert len(c._client_id) > len("sparc-backend-")
    assert c._username == b"test-user"
    assert c._password == b"test-password"
    assert c._reconnect_min_delay == 1 and c._reconnect_max_delay == 30
    assert c.on_connect is main.on_connect
    assert c.on_disconnect is main.on_disconnect
    assert c.on_message is main.on_message


def test_create_mqtt_client_requires_credentials(monkeypatch):
    monkeypatch.setattr(main, "MQTT_USERNAME", "")
    monkeypatch.setattr(main, "MQTT_PASSWORD", "")
    with pytest.raises(RuntimeError, match="MQTT_USERNAME and MQTT_PASSWORD"):
        main.create_mqtt_client()


def test_create_mqtt_client_enables_tls(monkeypatch):
    from unittest.mock import MagicMock

    client = MagicMock()
    monkeypatch.setattr(main.mqtt, "Client", lambda *args, **kwargs: client)
    monkeypatch.setattr(main, "MQTT_USERNAME", "test-user")
    monkeypatch.setattr(main, "MQTT_PASSWORD", "test-password")
    monkeypatch.setattr(main, "MQTT_TLS", True)

    main.create_mqtt_client()

    client.username_pw_set.assert_called_once_with("test-user", "test-password")
    client.tls_set.assert_called_once_with()


# --- /api/logs ------------------------------------------------------------
def test_logs_default_limit(client, fake_db):
    fake_db.rows = [{"id": 1, "event_type": "PIN_WRONG", "tamper_alert": 1}]
    r = client.get("/api/logs")
    assert r.status_code == 200
    assert r.json() == {
        "status": "ok",
        "count": 1,
        "data": [{"id": 1, "event_type": "PIN_WRONG", "tamper_alert": True}],
    }
    assert fake_db.executed[-1][1] == (30,)
    assert fake_db.closed >= 1


@pytest.mark.parametrize("limit", [1, 200])
def test_logs_limit_bounds_ok(client, fake_db, limit):
    assert client.get(f"/api/logs?limit={limit}").status_code == 200
    assert fake_db.executed[-1][1] == (limit,)


@pytest.mark.parametrize("limit", ["0", "-5", "201", "10000", "abc"])
def test_logs_limit_bounds_rejected(client, fake_db, limit):
    assert client.get(f"/api/logs?limit={limit}").status_code == 422
    assert not any("sparc_logs" in e[0] for e in fake_db.executed)


def test_logs_event_type_filter(client, fake_db):
    r = client.get("/api/logs?event_type=CC_TEST&limit=5")
    assert r.status_code == 200
    sql, params = fake_db.executed[-1]
    assert "WHERE event_type = %s" in sql
    assert params == ("CC_TEST", 5)


def test_logs_db_down_hides_detail(client, fake_db):
    fake_db.fail = True
    r = client.get("/api/logs")
    assert r.status_code == 500
    assert "secret-host" not in r.text


def test_logs_connection_closed_on_query_error(client, fake_db, monkeypatch):
    def bad_execute(self, sql, params=None):
        raise RuntimeError("query error")

    monkeypatch.setattr(FakeCursor, "execute", bad_execute)
    before = fake_db.closed
    assert client.get("/api/logs").status_code == 500
    assert fake_db.closed == before + 1


# --- /api/events ----------------------------------------------------------
def test_events_returns_saved_events_without_database_access(client, fake_db):
    r = client.get("/api/events")
    expected = sorted(main.SAVED_EVENTS)

    assert r.status_code == 200
    assert r.json() == {
        "status": "ok",
        "count": len(expected),
        "data": expected,
    }
    assert fake_db.executed == []
    assert fake_db.closed == 0


def test_cors_header(client):
    r = client.get("/api/logs", headers={"Origin": "http://localhost:5500"})
    assert r.headers.get("access-control-allow-origin") in ("*", "http://localhost:5500")


# --- /api/test-insert -----------------------------------------------------
def test_test_endpoint_disabled_by_default(client, fake_db):
    assert main.ENABLE_TEST_ENDPOINT is False
    assert client.post("/api/test-insert").status_code == 404
    assert fake_db.inserts == []


def test_test_endpoint_enabled_uses_cc_test(client, fake_db, monkeypatch):
    monkeypatch.setattr(main, "ENABLE_TEST_ENDPOINT", True)
    r = client.post("/api/test-insert")
    assert r.status_code == 200
    assert fake_db.inserts[0][1][0] == "CC_TEST"


def test_no_command_endpoint(client):
    # Perintah dikirim dashboard langsung ke broker, bukan lewat backend.
    paths = {getattr(r, "path", "") for r in main.app.routes}
    assert not any("command" in p for p in paths)


def test_env_bool(monkeypatch):
    for v, exp in [("true", True), ("1", True), ("false", False), ("0", False), ("", False)]:
        monkeypatch.setenv("X_FLAG", v)
        assert main.env_bool("X_FLAG") is exp
    monkeypatch.delenv("X_FLAG")
    assert main.env_bool("X_FLAG") is False
    assert main.env_bool("X_FLAG", True) is True


# --- zona waktu WIB -------------------------------------------------------
def test_to_wib_iso_from_naive_utc():
    assert main.to_wib_iso(datetime(2026, 11, 13, 14, 48, 13)) == "2026-11-13T21:48:13+07:00"


def test_to_wib_iso_crosses_midnight():
    assert main.to_wib_iso(datetime(2026, 12, 31, 20, 0, 0)) == "2027-01-01T03:00:00+07:00"


def test_to_wib_iso_aware_input():
    aware = datetime(2026, 11, 13, 14, 48, 13, tzinfo=timezone.utc)
    assert main.to_wib_iso(aware) == "2026-11-13T21:48:13+07:00"


def test_db_session_forced_utc():
    assert main.DB_CONFIG["init_command"] == "SET time_zone = '+00:00'"


def test_logs_waktu_in_wib(client, fake_db):
    fake_db.rows = [{"id": 7, "event_type": "LOCKED", "tamper_alert": 0,
                     "waktu": datetime(2026, 11, 15, 8, 0, 0)}]
    row = client.get("/api/logs").json()["data"][0]
    assert row["waktu"] == "2026-11-15T15:00:00+07:00"
