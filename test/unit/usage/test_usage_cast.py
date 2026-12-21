"""A call has one ledger row. Combined casts and unscoped calls stay separate."""

from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

from application.usage.cast import meter_chat
from application.usage.track_usage import UsageService
from core.storage.layout import StorageLayout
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
    state.chat_session = {"characterName": "Renamed"}
    single = summary(scope=["chat"])
    assert single["requests"] == 2 and single["castLabel"] == "Renamed"
    assert "prefilled" not in single
    state.chat_session = {"usageCast": ["Renamed", "Aki", "Player"], "playerCharacter": "Player"}
    group = summary(scope=["chat"])
    assert group["requests"] == 1 and group["castLabel"] == "Aki、Renamed"
    assert summary(cast=[group["castKey"]])["requests"] == 1
    assert summary(cast=[single["castKey"]])["requests"] == 2
    state.chat_session = {"characterName": "Aki"}
    assert summary(scope=["chat"])["requests"] == 0
