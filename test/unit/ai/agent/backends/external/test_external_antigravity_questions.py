"""Antigravity's questions and named choices, relayed to the user's input card."""

from __future__ import annotations

from antigravity_doubles import AnsweringHost, replies, scripted
from external_agent_doubles import collect, make_session, make_task


def elicit(**params) -> dict:
    return {"request": "elicitation/create", "params": params}


def test_questions_are_relayed_to_the_user_and_answered_in_the_agents_format(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    form = {
        "type": "object",
        "properties": {
            "q1": {"type": "string", "title": "Which database?", "oneOf": [
                {"const": "pg", "title": "PostgreSQL"}, {"const": "lite", "title": "SQLite"},
            ]},
            "q1_other": {"type": "string", "title": "Something else"},
            "q2": {"type": "string", "title": "Name the table"},
            "q3": {"type": "boolean", "title": "Add an index?"},
            "q4": {"type": "integer", "title": "How many rows?"},
            "q5": {
                "type": "array", "title": "Which extras?", "items": {"enum": ["x", "y"], "enumNames": ["Ex", "Why"]},
            },
        },
    }
    turn = [
        elicit(message="Set up storage", requestedSchema=form, toolCallId="ask-1"),
        elicit(message="Pick one", requestedSchema={"type": "object", "properties": {
            "q1": {"type": "string", "enum": ["a", "b"]},
        }}),
        elicit(mode="url", url="https://example.com/sign-in", message="Sign in"),
        elicit(message="Ready to go on?", requestedSchema={"type": "object", "properties": {}}),
    ]
    adapter, log = scripted(tmp_path, turn=turn)
    # Yes/no questions are the agent asking the user: a card even at full access.
    host = AnsweringHost(["o2", "orders", True, "3", "1, Why", "o9", True], verdicts={"external_step": True})
    out = run_async(collect(adapter, session, make_task(), host))

    first, second, url, ready = (reply["result"] for reply in replies(log))
    assert first == {"action": "accept", "content": {"q1": "lite", "q2": "orders", "q3": True, "q4": 3, "q5": ["x", "y"]}}
    assert second == {"action": "cancel"} and url == {"action": "decline"}
    assert ready == {"action": "accept", "content": {}}
    asked = [
        (item.kind, item.question, [(option.value, option.label) for option in item.options]) for item in host.inputs
    ]
    assert asked == [
        ("question", "Set up storage\n\nWhich database?", [("o1", "PostgreSQL"), ("o2", "SQLite")]),
        ("question", "Set up storage\n\nName the table", []),
        ("confirmation", "Set up storage\n\nAdd an index?", []),
        ("question", "Set up storage\n\nHow many rows?", []),
        ("question", "Set up storage\n\nWhich extras?\n1. Ex\n2. Why", []),
        ("question", "Pick one", [("o1", "a"), ("o2", "b")]),
        ("confirmation", "Ready to go on?", []),
    ]
    assert host.checks == []
    assert out[-1].payload.status == "succeeded"


def test_permission_requests_with_named_choices_are_put_to_the_user(tmp_path, run_async):
    session = make_session(tmp_path, "antigravity")
    choices = [
        {"optionId": "plan-a", "name": "Keep the old API", "kind": "select"},
        {"optionId": "plan-b", "name": "Switch to the new API"},
        {"optionId": "always", "name": "Always allow", "kind": "allow_always"},
        {"optionId": "no", "name": "Reject", "kind": "reject_once"},
    ]
    content = [{"type": "content", "content": {"type": "text", "text": "Both work; which do you prefer?"}}]
    ask_choice = {"request": "session/request_permission", "params": {
        "toolCall": {"toolCallId": "c1", "title": "Choose an approach", "content": content}, "options": choices,
    }}
    turn = [ask_choice, ask_choice]
    adapter, log = scripted(tmp_path, turn=turn)
    host = AnsweringHost(["o2"])
    run_async(collect(adapter, session, make_task(), host))

    picked, unanswered = (reply["result"]["outcome"] for reply in replies(log))
    assert picked == {"outcome": "selected", "optionId": "plan-b"}
    assert unanswered == {"outcome": "selected", "optionId": "no"}
    request = host.inputs[0]
    assert request.question == "Choose an approach\n\nBoth work; which do you prefer?"
    assert [(option.value, option.label) for option in request.options] == [
        ("o1", "Keep the old API"), ("o2", "Switch to the new API"), ("o3", "Reject"),
    ]
    assert host.checks == []


def test_array_bounds_do_not_turn_a_partial_reply_into_a_choice(run_async):
    from ai.agent.backends.external.antigravity_questions import answer_form

    field = {"type": "array", "minItems": 2, "maxItems": 2, "items": {"enum": ["x", "y", "z"]}}
    params = {"requestedSchema": {"properties": {"q": field}}}
    for reply in ("1", "1,1", "x,z,y", "1,9"):
        assert run_async(answer_form(params, AnsweringHost([reply]))) == {"action": "cancel"}
    result = run_async(answer_form(params, AnsweringHost(["1，z"])))
    assert result == {"action": "accept", "content": {"q": ["x", "z"]}}
