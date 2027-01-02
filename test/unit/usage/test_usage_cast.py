"""A call has one ledger row. Combined casts and unscoped calls stay separate."""

from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

from application.chat.host.events import LifecycleEvents
from application.chat.host.session_lifecycle import ChatSessionLifecycle, SessionEffects
from application.usage.cast import meter_chat, session_cast_fields
from application.usage.track_usage import UsageService
from core.storage.layout import StorageLayout
from core.storage.migrations.main_db import MAIN_DB_MIGRATIONS
from core.storage.sqlite_engine import SqliteEngine
from core.storage.stores.usage_store import SqliteUsageStore
from frontend_bridge_core.routes import usage_routes
from sdk.adapters import usage


def test_global_chat_and_combination_totals(tmp_path, monkeypatch):
    store = SqliteUsageStore(SqliteEngine("usage", ":memory:"))
    store.migrate()
    service = UsageService(StorageLayout(tmp_path), store)
    monkeypatch.setattr(service, "_refresh_in_background", lambda: None)
    monkeypatch.setattr(usage_routes, "_service", lambda _: service)
    monkeypatch.setattr(usage, "_sink", store.record)
    mika = SimpleNamespace(name="Mika", id="one")
    aki = SimpleNamespace(name="Aki", id="two")
    config = SimpleNamespace(config=SimpleNamespace(characters=[mika, aki]))
    args = SimpleNamespace(player_character="Player")
    state = SimpleNamespace(config_manager=config, chat_session={})

    def summary(**query):
        return usage_routes._summary(SimpleNamespace(state=state, query=query)).data

    def send(feature="chat"):
        usage.report_usage(usage.UsageEvent(kind="llm", provider="sample", model="test", feature=feature,
                                          reported_cost=1, reported_currency="USD"))

    send()  # historical row with no cast
    startup = SimpleNamespace(config=config, character_names=("Mika", "Player"))
    with meter_chat(startup, args):
        send()
        send("settings")
    mika.name = "Renamed"
    startup.character_names = ("Renamed",)
    with meter_chat(startup, args):
        send()
    startup.character_names = ("Aki", "Player", "Renamed", "Aki")
    with meter_chat(startup, args), ThreadPoolExecutor(1) as pool:
        pool.submit(send, "speech").result()
    send()
    total = summary()
    assert total["requests"] == 6
    assert len(total["casts"]) == 2
    assert summary(scope=["chat"])["requests"] == 0
    state.chat_session = {"sessionId": "session-1", "characterName": "Renamed"}
    single = summary(scope=["chat"])
    assert single["requests"] == 2 and single["castLabel"] == "Renamed"
    assert "prefilled" not in single
    state.chat_session = {
        "sessionId": "session-1",
        "usageCast": ["Renamed", "Aki", "Player"],
        "playerCharacter": "Player",
    }
    group = summary(scope=["chat"])
    assert group["requests"] == 1 and group["castLabel"] == "Aki、Renamed"
    assert summary(cast=[group["castKey"]])["requests"] == 1
    assert summary(cast=[single["castKey"]])["requests"] == 2
    state.chat_session = {"sessionId": "session-1", "characterName": "Aki"}
    assert summary(scope=["chat"])["requests"] == 0


def test_active_chat_keeps_stable_cast_key_when_character_is_renamed(tmp_path, monkeypatch):
    store = SqliteUsageStore(SqliteEngine("usage", ":memory:"))
    store.migrate()
    service = UsageService(StorageLayout(tmp_path), store)
    monkeypatch.setattr(service, "_refresh_in_background", lambda: None)
    monkeypatch.setattr(usage_routes, "_service", lambda _: service)
    monkeypatch.setattr(usage, "_sink", store.record)

    mika = SimpleNamespace(name="Mika", id="one")
    aki = SimpleNamespace(name="Aki", id="two")
    config = SimpleNamespace(config=SimpleNamespace(characters=[mika, aki]))
    args = SimpleNamespace(player_character="Player")
    startup = SimpleNamespace(config=config, character_names=("Mika", "Aki", "Player"))

    with meter_chat(startup, args):
        usage.report_usage(usage.UsageEvent(
            kind="llm", provider="sample", model="test", feature="chat",
            reported_cost=1, reported_currency="USD",
        ))

    state = SimpleNamespace(
        config_manager=config,
        chat_session={
            "sessionId": "session-1",
            "characterName": "Mika",
            "playerCharacter": "Player",
            **session_cast_fields(config, ["Mika", "Aki", "Player"], "Player"),
        },
        chat_stream=SimpleNamespace(get_snapshot=lambda sid: {"sessionId": sid, "sessionClosedReason": ""}),
    )

    # Rename Mika while the chat stays open (state.chat_session still holds the launch-time names).
    mika.name = "Renamed"
    renamed_summary = usage_routes._summary(SimpleNamespace(state=state, query={"scope": ["chat"]})).data
    assert renamed_summary["requests"] == 1
    assert renamed_summary["castKey"] == '["id:one", "id:two"]'
    assert renamed_summary["castLabel"] == "Aki、Renamed"

    # Even if a character is deleted mid-session, stable castKey still matches recorded rows.
    config.config.characters = [aki]
    deleted_summary = usage_routes._summary(SimpleNamespace(state=state, query={"scope": ["chat"]})).data
    assert deleted_summary["requests"] == 1
    assert deleted_summary["castKey"] == '["id:one", "id:two"]'
    assert deleted_summary["castLabel"] == "Aki、Mika"


def test_closed_chat_session_is_not_served_as_current_scope(tmp_path, monkeypatch):
    store = SqliteUsageStore(SqliteEngine("usage", ":memory:"))
    store.migrate()
    service = UsageService(StorageLayout(tmp_path), store)
    monkeypatch.setattr(service, "_refresh_in_background", lambda: None)
    monkeypatch.setattr(usage_routes, "_service", lambda _: service)
    monkeypatch.setattr(usage, "_sink", store.record)

    mika = SimpleNamespace(name="Mika", id="one")
    config = SimpleNamespace(config=SimpleNamespace(characters=[mika]))
    args = SimpleNamespace(player_character="Player")
    with meter_chat(SimpleNamespace(config=config, character_names=("Mika",)), args):
        usage.report_usage(usage.UsageEvent(
            kind="llm", provider="sample", model="test", feature="chat",
            reported_cost=1, reported_currency="USD",
        ))

    stream_snapshot: dict[str, str] | None = {"sessionId": "session-1", "sessionClosedReason": ""}
    stream = SimpleNamespace(
        get_snapshot=lambda sid: stream_snapshot if sid == "session-1" else None,
        close_session=lambda *_a, **_kw: None,
        delete_session=lambda _sid: None,
    )
    state = SimpleNamespace(
        config_manager=config,
        chat_stream=stream,
        chat_session={
            "sessionId": "session-1",
            "characterName": "Mika",
            "playerCharacter": "Player",
            **session_cast_fields(config, ["Mika"], "Player"),
        },
    )

    def current():
        return usage_routes._summary(SimpleNamespace(state=state, query={"scope": ["chat"]})).data

    assert current()["requests"] == 1

    # Once the stream marks sessionClosedReason, stop serving the closed chat immediately.
    stream_snapshot = {"sessionId": "session-1", "sessionClosedReason": "ended"}
    closed = current()
    assert closed["requests"] == 0 and closed["castKey"] == "" and closed["castLabel"] == ""

    # Deleted stream snapshot must not fall back to stale chat_session fields either.
    stream_snapshot = None
    deleted = current()
    assert deleted["requests"] == 0 and deleted["castKey"] == "" and deleted["castLabel"] == ""

    # release_stream clears sessionId and usage cast metadata even if characterName remains.
    lifecycle = ChatSessionLifecycle(
        state,
        LifecycleEvents(),
        SessionEffects(
            configure_mobile=lambda *_a, **_kw: None,
            stop_mobile=lambda _s: None,
            remember_history=lambda _s, _p: True,
            clear_story=lambda _s: None,
        ),
    )
    try:
        lifecycle.begin("session-1")
        lifecycle.release_stream("session-1")
    finally:
        lifecycle.dispose()

    assert state.chat_session["sessionId"] == ""
    assert state.chat_session["usageCast"] == []
    assert state.chat_session["usageCastKey"] == ""
    assert state.chat_session["usageCastLabel"] == ""

    # Without chat_stream, an inactive session (empty sessionId) still yields empty current-chat scope.
    state.chat_stream = None
    after_release = current()
    assert after_release["requests"] == 0 and after_release["castKey"] == "" and after_release["castLabel"] == ""


def test_main_db_v3_migration_upgrades_legacy_usage_events_table(tmp_path):
    assert MAIN_DB_MIGRATIONS[-1].version == 3
    db_path = tmp_path / "shinsekai.db"

    v2_engine = SqliteEngine("db.main", db_path, migrations=MAIN_DB_MIGRATIONS[:2])
    try:
        v2_engine.migrate()
        assert v2_engine.schema_version() == 2
        with v2_engine.write_connection() as conn:
            conn.execute(
                """
                CREATE TABLE usage_events (
                    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at          REAL NOT NULL,
                    kind                TEXT NOT NULL,
                    provider            TEXT NOT NULL,
                    model               TEXT NOT NULL,
                    tier                TEXT NOT NULL DEFAULT '',
                    feature             TEXT NOT NULL DEFAULT '',
                    base_host           TEXT NOT NULL DEFAULT '',
                    input_tokens        INTEGER NOT NULL DEFAULT 0,
                    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
                    cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
                    output_tokens       INTEGER NOT NULL DEFAULT 0,
                    reasoning_tokens    INTEGER NOT NULL DEFAULT 0,
                    characters          INTEGER NOT NULL DEFAULT 0,
                    reported_cost       REAL,
                    reported_currency   TEXT NOT NULL DEFAULT ''
                )
                """
            )
            conn.execute(
                """
                INSERT INTO usage_events (created_at, kind, provider, model, input_tokens)
                VALUES (100.0, 'llm', 'sample', 'legacy-model', 42)
                """
            )
    finally:
        v2_engine.close()

    engine = SqliteEngine("db.main", db_path, migrations=MAIN_DB_MIGRATIONS)
    try:
        engine.migrate()
        assert engine.schema_version() == 3
        with engine.read_connection() as conn:
            columns = {row[1] for row in conn.execute("PRAGMA table_info(usage_events)")}
            indexes = {row[1] for row in conn.execute("PRAGMA index_list(usage_events)")}
        assert {"images", "cast_key", "cast_label"}.issubset(columns)
        assert {"idx_usage_cast_date", "idx_usage_events_created"}.issubset(indexes)

        store = SqliteUsageStore(engine)
        store.migrate()  # idempotent after v3 migration
        store.record(usage.UsageEvent(
            created_at=200.0, kind="llm", provider="sample", model="new-model",
            cast_key='["id:one"]', cast_label="Mika",
        ))
        all_events = store.events()
        assert len(all_events) == 2
        assert all_events[0].model == "legacy-model"
        assert all_events[0].images == 0 and all_events[0].cast_key == "" and all_events[0].cast_label == ""
        scoped = store.events(cast_key='["id:one"]')
        assert len(scoped) == 1 and scoped[0].model == "new-model"
    finally:
        engine.close()
