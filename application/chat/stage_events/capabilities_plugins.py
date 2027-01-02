"""Story, behavior, outfit, memory mode, and plugin presentation event handlers."""

from __future__ import annotations

from sdk.stage_layers import extract_stage_layer_options

from .snapshot import EventDict, EventFoldSpec, EventHandler, SnapshotDict, parse_int

_MAX_PLUGIN_BEHAVIOR_EVENTS = 32
_MAX_PLUGIN_PAGE_PRESENTATIONS = 8
_MAX_PRESENTATIONS_PER_PLUGIN = 4

_STORY_LAST_EVENT_TYPES = (
    "story.node.entered",
    "story.node.unlocked",
    "story.cast.replace",
    "story.ending.reached",
)


def _fold_story_state_replace(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    story = event.get("story")
    if isinstance(story, dict):
        next_snapshot["story"] = dict(story)


def _fold_behavior_state_replace(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    behavior = event.get("behavior")
    next_snapshot["behavior"] = (
        dict(behavior) if isinstance(behavior, dict) else None
    )


def _make_story_last_event_handler(event_type: str) -> EventHandler:
    def _handle(next_snapshot: SnapshotDict, event: EventDict) -> None:
        existing = next_snapshot.get("story")
        if not isinstance(existing, dict):
            return
        story = dict(existing)
        payload = event.get("payload")
        if isinstance(payload, dict):
            story["lastEvent"] = {
                "type": event_type,
                "payload": dict(payload),
                "revision": event.get("revision"),
            }
        next_snapshot["story"] = story

    return _handle


def _fold_outfit_state(next_snapshot: SnapshotDict, event: EventDict) -> None:
    outfits = event.get("outfits")
    if isinstance(outfits, dict):
        next_snapshot["outfits"] = {
            str(cname): dict(state_item)
            for cname, state_item in outfits.items()
            if str(cname).strip() and isinstance(state_item, dict)
        }
    if isinstance(event.get("autoOutfitSwitch"), bool):
        next_snapshot["autoOutfitSwitch"] = bool(event["autoOutfitSwitch"])
    catalog = event.get("outfitCatalog")
    if isinstance(catalog, dict):
        next_snapshot["outfitCatalog"] = {
            str(cname): dict(entry)
            for cname, entry in catalog.items()
            if str(cname).strip() and isinstance(entry, dict)
        }


def _fold_memory_mode(next_snapshot: SnapshotDict, event: EventDict) -> None:
    mode = str(event.get("memoryMode") or "").strip()
    if mode in {"isolated", "shared", "inherit_readonly"}:
        next_snapshot["memoryMode"] = mode


def _fold_plugin_page_present(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    plugin_id = str(event.get("pluginId") or "").strip()[:128]
    page_id = str(event.get("pageId") or "").strip()[:128]
    presentation_id = str(event.get("presentationId") or "").strip()[:128]
    if not plugin_id or not page_id or not presentation_id:
        return
    current = [
        dict(item)
        for item in (next_snapshot.get("pluginPagePresentations") or [])
        if isinstance(item, dict)
        and (
            str(item.get("pluginId") or "") != plugin_id
            or str(item.get("presentationId") or "") != presentation_id
        )
    ]
    per_plugin_count = sum(
        1 for item in current if str(item.get("pluginId") or "") == plugin_id
    )
    while per_plugin_count >= _MAX_PRESENTATIONS_PER_PLUGIN:
        for idx, item in enumerate(current):
            if str(item.get("pluginId") or "") == plugin_id:
                current.pop(idx)
                per_plugin_count -= 1
                break
    raw_mode = str(event.get("mode") or "overlay").strip().lower()
    mode = raw_mode if raw_mode in {"overlay", "layer"} else "overlay"
    layer_fields = extract_stage_layer_options(event, strict=False)
    entry: dict[str, object] = {
        "mode": mode,
        "pageId": page_id,
        "payload": (
            dict(event.get("payload"))
            if isinstance(event.get("payload"), dict)
            else {}
        ),
        "pluginId": plugin_id,
        "presentationId": presentation_id,
        **layer_fields,
    }
    current.append(entry)
    next_snapshot["pluginPagePresentations"] = current[-_MAX_PLUGIN_PAGE_PRESENTATIONS:]


def _fold_plugin_page_dismiss(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    plugin_id = str(event.get("pluginId") or "").strip()
    presentation_id = str(event.get("presentationId") or "").strip()
    next_snapshot["pluginPagePresentations"] = [
        dict(item)
        for item in (next_snapshot.get("pluginPagePresentations") or [])
        if isinstance(item, dict)
        and (
            str(item.get("pluginId") or "") != plugin_id
            or str(item.get("presentationId") or "") != presentation_id
        )
    ]


def _fold_plugin_behavior_event(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    """Retain a bounded outbox of live plugin behavior events for snapshot/gap recovery."""
    plugin_id = str(event.get("pluginId") or "").strip()[:128]
    event_type = str(event.get("eventType") or "").strip()[:128]
    if not plugin_id or not event_type:
        return
    payload = dict(event.get("payload")) if isinstance(event.get("payload"), dict) else {}
    seq = parse_int(event.get("seq"), parse_int(next_snapshot.get("eventSeq"), 0))
    current = [
        dict(item)
        for item in (next_snapshot.get("pluginBehaviorEvents") or [])
        if isinstance(item, dict) and (seq <= 0 or parse_int(item.get("seq"), 0) != seq)
    ]
    current.append(
        {
            "eventType": event_type,
            "payload": payload,
            "pluginId": plugin_id,
            "seq": seq,
        }
    )
    next_snapshot["pluginBehaviorEvents"] = current[-_MAX_PLUGIN_BEHAVIOR_EVENTS:]


HANDLERS: dict[str, EventFoldSpec] = {
    "story.state.replace": EventFoldSpec(_fold_story_state_replace),
    **{
        event_type: EventFoldSpec(_make_story_last_event_handler(event_type))
        for event_type in _STORY_LAST_EVENT_TYPES
    },
    "behavior.state.replace": EventFoldSpec(_fold_behavior_state_replace),
    "outfit.state": EventFoldSpec(_fold_outfit_state),
    "memory.mode": EventFoldSpec(_fold_memory_mode),
    "plugin.page.present": EventFoldSpec(_fold_plugin_page_present),
    "plugin.page.dismiss": EventFoldSpec(_fold_plugin_page_dismiss),
    "plugin.behavior.event": EventFoldSpec(_fold_plugin_behavior_event),
}
