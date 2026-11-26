import json

import pytest

import main

BASE = {
    "event": "PACKAGE_DEPOSITED",
    "isi_persen": 75,
    "berat_g": 1250,
    "jumlah_paket": 2,
    "status_kunci": "LOCKED",
    "tamper_alert": False,
}


def make(**over):
    d = dict(BASE)
    d.update(over)
    return d


def enc(d):
    return json.dumps(d).encode()


# --- parsing tamper_alert -------------------------------------------------
@pytest.mark.parametrize(
    "raw,expected",
    [
        (True, True), (False, False),
        (1, True), (0, False),
        ("1", True), ("0", False),
        ("true", True), ("false", False),
        ("TRUE", True), (" False ", False),
    ],
)
def test_tamper_alert_parsing(raw, expected):
    p = main.TelemetryPayload.model_validate(make(tamper_alert=raw))
    assert p.tamper_alert is expected


def test_string_zero_is_false():
    # Jebakan klasik: bool("0") == True di Python. Harus False.
    assert main.TelemetryPayload.model_validate(make(tamper_alert="0")).tamper_alert is False


@pytest.mark.parametrize("raw", [2, -1, "yes", "abc", 1.5, [], {}])
def test_tamper_alert_invalid(raw):
    with pytest.raises(main.ValidationError):
        main.TelemetryPayload.model_validate(make(tamper_alert=raw))


def test_tamper_alert_default_false():
    d = make()
    del d["tamper_alert"]
    assert main.TelemetryPayload.model_validate(d).tamper_alert is False


# --- validasi payload -----------------------------------------------------
def test_contract_example_valid():
    p = main.TelemetryPayload.model_validate(BASE)
    assert p.event == "PACKAGE_DEPOSITED" and p.status_kunci == "LOCKED"


@pytest.mark.parametrize(
    "over",
    [
        {"status_kunci": "TERKUNCI"},
        {"status_kunci": "locked"},
        {"isi_persen": 150},
        {"isi_persen": -1},
        {"jumlah_paket": -1},
        {"berat_g": "berat"},
        {"event": ""},
        {"event": "paket masuk"},
        {"save_log": "maybe"},
        {"event": "A" * 31},
        {"berat_g": 100000},
        {"jumlah_paket": 2_147_483_648},
    ],
)
def test_invalid_payloads(over):
    with pytest.raises(main.ValidationError):
        main.TelemetryPayload.model_validate(make(**over))


@pytest.mark.parametrize(
    "missing", ["event", "isi_persen", "berat_g", "jumlah_paket", "status_kunci"]
)
def test_missing_required_field(missing):
    d = make()
    del d[missing]
    with pytest.raises(main.ValidationError):
        main.TelemetryPayload.model_validate(d)


def test_extra_fields_ignored():
    p = main.TelemetryPayload.model_validate(make(rssi=-60))
    assert "rssi" not in p.model_dump()


# --- aturan simpan --------------------------------------------------------
@pytest.mark.parametrize("event", sorted(main.SAVED_EVENTS))
def test_saved_events_are_saved(event):
    assert main.should_save(main.TelemetryPayload.model_validate(make(event=event)))


def test_saved_events_match_contract():
    assert main.SAVED_EVENTS == {
        "PACKAGE_DEPOSITED", "PACKAGE_REMOVED", "LOCKED", "UNLOCK_KEYPAD",
        "UNLOCK_DASHBOARD", "TAMPER_ALERT", "PIN_WRONG",
    }


def test_legacy_lock_changed_not_saved_without_flag():
    # LOCK_CHANGED sudah diganti LOCKED / UNLOCK_KEYPAD / UNLOCK_DASHBOARD.
    assert not main.should_save(main.TelemetryPayload.model_validate(make(event="LOCK_CHANGED")))


def test_telemetry_not_saved():
    assert not main.should_save(main.TelemetryPayload.model_validate(make(event="TELEMETRY")))


def test_unknown_event_not_saved_without_flag():
    assert not main.should_save(main.TelemetryPayload.model_validate(make(event="CC_TEST")))


def test_save_log_true_forces_save():
    assert main.should_save(
        main.TelemetryPayload.model_validate(make(event="TELEMETRY", save_log=True))
    )
    assert main.should_save(
        main.TelemetryPayload.model_validate(make(event="CC_TEST", save_log="1"))
    )


def test_save_log_false_blocks_save():
    assert not main.should_save(
        main.TelemetryPayload.model_validate(make(event="PACKAGE_DEPOSITED", save_log=False))
    )
    assert not main.should_save(
        main.TelemetryPayload.model_validate(make(event="TAMPER_ALERT", save_log="0"))
    )


# --- process_message (alur MQTT) -----------------------------------------
def test_process_saves_important_event(fake_db):
    assert main.process_message(enc(make(tamper_alert="1"))) == "saved"
    _sql, params = fake_db.inserts[0]
    assert params == ("PACKAGE_DEPOSITED", 75.0, 1250.0, 2, "LOCKED", 1)
    assert fake_db.commits == 1 and fake_db.closed == 1


def test_process_skips_telemetry(fake_db):
    assert main.process_message(enc(make(event="TELEMETRY"))) == "skipped"
    assert fake_db.inserts == []


def test_process_cc_test_with_save_log(fake_db):
    assert main.process_message(enc(make(event="CC_TEST", save_log=True))) == "saved"
    assert fake_db.inserts[0][1][0] == "CC_TEST"


@pytest.mark.parametrize(
    "raw", [b"bukan json", b"\xff\xfe\x00", b"[1,2,3]", b"123", b"null", b"", b"{"]
)
def test_process_garbage_does_not_raise(fake_db, raw):
    assert main.process_message(raw) == "invalid"
    assert fake_db.inserts == []


def test_process_invalid_schema(fake_db):
    assert main.process_message(enc(make(status_kunci="TERBUKA"))) == "invalid"
    assert fake_db.inserts == []


def test_process_db_error_does_not_raise(fake_db):
    fake_db.fail = True
    assert main.process_message(enc(make())) == "db_error"


def test_on_message_never_raises(monkeypatch):
    def boom(_):
        raise RuntimeError("x")

    monkeypatch.setattr(main, "process_message", boom)
    msg = type("M", (), {"payload": b"{}"})()
    main.on_message(None, None, msg)  # tidak boleh melempar
