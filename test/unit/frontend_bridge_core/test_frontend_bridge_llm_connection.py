from __future__ import annotations

import json
import urllib.error
from io import BytesIO
from unittest import mock

import pytest

from frontend_bridge_core.config import (
    LlmModelDiscoveryHttpError,
    _anthropic_messages_endpoint,
    _fetch_llm_models,
    _llm_model_provider_kind,
    _llm_models_endpoint,
    _openai_chat_endpoint,
    _test_llm_connection,
)
from sdk.exception.presenter import format_llm_exception_message


def test_openai_chat_endpoint_appends_chat_completions_without_models_path():
    assert _openai_chat_endpoint("http://127.0.0.1:1234/v1") == (
        "http://127.0.0.1:1234/v1/chat/completions"
    )


def test_anthropic_messages_endpoint_accepts_root_versioned_and_full_urls():
    assert _anthropic_messages_endpoint("https://api.anthropic.com") == (
        "https://api.anthropic.com/v1/messages"
    )
    assert _anthropic_messages_endpoint("https://api.anthropic.com/v1") == (
        "https://api.anthropic.com/v1/messages"
    )
    assert _anthropic_messages_endpoint("https://proxy.example.com/anthropic/v1/messages") == (
        "https://proxy.example.com/anthropic/v1/messages"
    )


def test_llm_connection_test_posts_minimal_chat_request():
    response = mock.Mock()
    response.__enter__ = mock.Mock(return_value=response)
    response.__exit__ = mock.Mock(return_value=False)
    response.read.return_value = b'{"id":"chatcmpl-test"}'

    with mock.patch("urllib.request.urlopen", return_value=response) as urlopen:
        result = _test_llm_connection(
            {
                "apiKey": "sk-test",
                "baseUrl": "http://127.0.0.1:1234/v1",
                "model": "local-model",
                "provider": "Local",
            }
        )

    assert result == {"message": "LLM 连通检测通过。"}
    request = urlopen.call_args.args[0]
    assert request.full_url == "http://127.0.0.1:1234/v1/chat/completions"
    payload = json.loads(request.data.decode("utf-8"))
    assert payload["model"] == "local-model"
    assert payload["messages"] == [{"role": "user", "content": "ping"}]


def test_claude_connection_test_posts_anthropic_messages_request_without_duplicate_v1():
    response = mock.Mock()
    response.__enter__ = mock.Mock(return_value=response)
    response.__exit__ = mock.Mock(return_value=False)
    response.read.return_value = b'{"id":"msg-test"}'

    with mock.patch("urllib.request.urlopen", return_value=response) as urlopen:
        result = _test_llm_connection(
            {
                "apiKey": "sk-ant",
                "baseUrl": "https://api.anthropic.com/v1",
                "model": "claude-3-5-sonnet-20240620",
                "provider": "Claude",
            }
        )

    assert result == {"message": "LLM 连通检测通过。"}
    request = urlopen.call_args.args[0]
    assert request.full_url == "https://api.anthropic.com/v1/messages"
    assert request.get_header("X-api-key") == "sk-ant"
    assert request.get_header("Anthropic-version") == "2023-06-01"
    payload = json.loads(request.data.decode("utf-8"))
    assert payload == {
        "max_tokens": 1,
        "messages": [{"role": "user", "content": "ping"}],
        "model": "claude-3-5-sonnet-20240620",
    }


def test_gemini_connection_test_uses_openai_compatible_chat_api():
    response = mock.Mock()
    response.__enter__ = mock.Mock(return_value=response)
    response.__exit__ = mock.Mock(return_value=False)
    response.read.return_value = b'{"id":"chatcmpl-gemini"}'

    with mock.patch("urllib.request.urlopen", return_value=response) as urlopen:
        _test_llm_connection(
            {
                "apiKey": "gemini-key",
                "baseUrl": "https://generativelanguage.googleapis.com/v1beta/openai",
                "model": "gemini-2.5-flash",
                "provider": "Gemini",
            }
        )

    request = urlopen.call_args.args[0]
    assert request.full_url == "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    assert request.headers["Authorization"] == "Bearer gemini-key"
    payload = json.loads(request.data.decode("utf-8"))
    assert payload["model"] == "gemini-2.5-flash"


def test_llm_provider_host_detection_rejects_lookalike_domains():
    assert _llm_model_provider_kind("Custom", "https://api.deepseek.com.evil/v1") == "openai_compatible"
    assert _llm_models_endpoint("Custom", "https://api.deepseek.com.evil/v1", "sk-test") == (
        "https://api.deepseek.com.evil/v1/models"
    )


def test_llm_connection_error_uses_presenter_balance_message():
    http_error = urllib.error.HTTPError(
        "https://api.example.test/v1/chat/completions",
        402,
        "Payment Required",
        {},
        BytesIO(b'{"error":{"message":"insufficient balance"}}'),
    )

    with mock.patch("urllib.request.urlopen", side_effect=http_error):
        with pytest.raises(LlmModelDiscoveryHttpError) as exc_info:
            _test_llm_connection(
                {
                    "apiKey": "sk-test",
                    "baseUrl": "https://api.example.test/v1",
                    "model": "model-a",
                    "provider": "OpenAI",
                }
            )

    message = format_llm_exception_message(exc_info.value, fallback_message="LLM 连通检测失败。")
    assert "余额" in message or "额度" in message
    assert "HTTP status: 402" in message


def test_ollama_connection_test_and_model_fetch_allow_empty_api_key():
    models_response = mock.Mock()
    models_response.__enter__ = mock.Mock(return_value=models_response)
    models_response.__exit__ = mock.Mock(return_value=False)
    models_response.read.return_value = b'{"data":[{"id":"qwen2.5:7b"}]}'

    chat_response = mock.Mock()
    chat_response.__enter__ = mock.Mock(return_value=chat_response)
    chat_response.__exit__ = mock.Mock(return_value=False)
    chat_response.read.return_value = b'{"id":"chatcmpl-ollama"}'

    with mock.patch("urllib.request.urlopen", side_effect=[models_response, chat_response]) as urlopen:
        models = _fetch_llm_models(
            {
                "apiKey": "",
                "baseUrl": "http://127.0.0.1:11434/v1",
                "provider": "Ollama",
            }
        )
        result = _test_llm_connection(
            {
                "apiKey": "",
                "baseUrl": "http://127.0.0.1:11434/v1",
                "model": "qwen2.5:7b",
                "provider": "Ollama",
            }
        )

    assert models == [{"id": "qwen2.5:7b", "tags": ["text"]}]
    assert result == {"message": "LLM 连通检测通过。"}
    models_req = urlopen.call_args_list[0].args[0]
    chat_req = urlopen.call_args_list[1].args[0]
    assert "Authorization" not in models_req.headers
    assert "Authorization" not in chat_req.headers

    with pytest.raises(ValueError):
        _fetch_llm_models({"apiKey": "", "baseUrl": "https://api.deepseek.com/v1", "provider": "Deepseek"})
    with pytest.raises(ValueError):
        _test_llm_connection(
            {
                "apiKey": "",
                "baseUrl": "https://api.deepseek.com/v1",
                "model": "deepseek-chat",
                "provider": "Deepseek",
            }
        )


def test_llm_connection_retries_with_max_completion_tokens_on_http_400():
    http_error = urllib.error.HTTPError(
        "https://api.openai.com/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO(
            b'{"error":{"message":"Unsupported parameter: \'max_tokens\' is not supported with this model. Use \'max_completion_tokens\' instead."}}'
        ),
    )
    response = mock.Mock()
    response.__enter__ = mock.Mock(return_value=response)
    response.__exit__ = mock.Mock(return_value=False)
    response.read.return_value = b'{"id":"chatcmpl-retry"}'

    with mock.patch("urllib.request.urlopen", side_effect=[http_error, response]) as urlopen:
        result = _test_llm_connection(
            {
                "apiKey": "sk-openai",
                "baseUrl": "https://api.openai.com/v1",
                "model": "gpt-5-mini",
                "provider": "ChatGPT",
            }
        )

    assert result == {"message": "LLM 连通检测通过。"}
    assert urlopen.call_count == 2
    first_payload = json.loads(urlopen.call_args_list[0].args[0].data.decode("utf-8"))
    second_payload = json.loads(urlopen.call_args_list[1].args[0].data.decode("utf-8"))
    assert first_payload["max_tokens"] == 1
    assert "max_tokens" not in second_payload
    assert second_payload["max_completion_tokens"] == 16


def test_llm_connection_retries_with_max_completion_tokens_on_http_422():
    http_error = urllib.error.HTTPError(
        "https://gateway.example.test/v1/chat/completions",
        422,
        "Unprocessable Entity",
        {},
        BytesIO(
            b'{"detail":[{"type":"extra_forbidden","loc":["body","max_tokens"],"msg":"Extra inputs are not permitted"}]}'
        ),
    )
    response = mock.Mock()
    response.__enter__ = mock.Mock(return_value=response)
    response.__exit__ = mock.Mock(return_value=False)
    response.read.return_value = b'{"id":"chatcmpl-422"}'

    with mock.patch("urllib.request.urlopen", side_effect=[http_error, response]) as urlopen:
        result = _test_llm_connection(
            {
                "apiKey": "sk-gw",
                "baseUrl": "https://gateway.example.test/v1",
                "model": "o3-mini",
                "provider": "Custom",
            }
        )

    assert result == {"message": "LLM 连通检测通过。"}
    assert urlopen.call_count == 2
    second_payload = json.loads(urlopen.call_args_list[1].args[0].data.decode("utf-8"))
    assert second_payload["max_completion_tokens"] == 16


def test_llm_connection_does_not_retry_unrelated_max_tokens_400():
    http_error = urllib.error.HTTPError(
        "https://api.example.test/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO(b'{"error":{"message":"Context length exceeded: prompt + max_tokens > 4096"}}'),
    )

    with mock.patch("urllib.request.urlopen", side_effect=http_error) as urlopen:
        with pytest.raises(LlmModelDiscoveryHttpError) as exc_info:
            _test_llm_connection(
                {
                    "apiKey": "sk-test",
                    "baseUrl": "https://api.example.test/v1",
                    "model": "some-model",
                    "provider": "Custom",
                }
            )

    assert urlopen.call_count == 1
    assert "Context length exceeded" in str(exc_info.value)


def test_llm_connection_preserves_original_error_when_fallback_also_unsupported():
    first_error = urllib.error.HTTPError(
        "https://proxy.example.test/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO(b'{"error":{"message":"max_tokens parameter is not supported for this route"}}'),
    )
    second_error = urllib.error.HTTPError(
        "https://proxy.example.test/v1/chat/completions",
        422,
        "Unprocessable Entity",
        {},
        BytesIO(b'{"error":{"message":"Unsupported parameter: max_completion_tokens"}}'),
    )

    with mock.patch("urllib.request.urlopen", side_effect=[first_error, second_error]) as urlopen:
        with pytest.raises(LlmModelDiscoveryHttpError) as exc_info:
            _test_llm_connection(
                {
                    "apiKey": "sk-proxy",
                    "baseUrl": "https://proxy.example.test/v1",
                    "model": "gpt-5-mini",
                    "provider": "Custom",
                }
            )

    assert urlopen.call_count == 2
    assert exc_info.value.status_code == 400
    assert "max_tokens parameter is not supported" in str(exc_info.value)


def test_llm_connection_steps_up_once_on_min_completion_tokens_error():
    first_error = urllib.error.HTTPError(
        "https://api.openai.com/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO(
            b'{"error":{"message":"Unsupported parameter: \'max_tokens\'. Use \'max_completion_tokens\' instead."}}'
        ),
    )
    second_error = urllib.error.HTTPError(
        "https://api.openai.com/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO(
            b'{"error":{"message":"Invalid value for \'max_completion_tokens\': must be greater than 16"}}'
        ),
    )
    response = mock.Mock()
    response.__enter__ = mock.Mock(return_value=response)
    response.__exit__ = mock.Mock(return_value=False)
    response.read.return_value = b'{"id":"chatcmpl-stepup"}'

    with mock.patch(
        "urllib.request.urlopen", side_effect=[first_error, second_error, response]
    ) as urlopen:
        result = _test_llm_connection(
            {
                "apiKey": "sk-openai",
                "baseUrl": "https://api.openai.com/v1",
                "model": "o3-mini",
                "provider": "ChatGPT",
            }
        )

    assert result == {"message": "LLM 连通检测通过。"}
    assert urlopen.call_count == 3
    third_payload = json.loads(urlopen.call_args_list[2].args[0].data.decode("utf-8"))
    assert "max_tokens" not in third_payload
    assert third_payload["max_completion_tokens"] == 64


def test_llm_connection_does_not_step_up_on_upper_bound_error():
    first_error = urllib.error.HTTPError(
        "https://api.openai.com/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO(b'{"error":{"message":"Use \'max_completion_tokens\' instead of \'max_tokens\'."}}'),
    )
    second_error = urllib.error.HTTPError(
        "https://api.openai.com/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO(
            b'{"error":{"message":"max_completion_tokens cannot be greater than 128 for this tier"}}'
        ),
    )

    with mock.patch("urllib.request.urlopen", side_effect=[first_error, second_error]) as urlopen:
        with pytest.raises(LlmModelDiscoveryHttpError) as exc_info:
            _test_llm_connection(
                {
                    "apiKey": "sk-openai",
                    "baseUrl": "https://api.openai.com/v1",
                    "model": "o3-mini",
                    "provider": "ChatGPT",
                }
            )

    assert urlopen.call_count == 2
    assert "cannot be greater than 128" in str(exc_info.value)


def test_llm_connection_retries_and_steps_up_on_localized_chinese_errors():
    first_error = urllib.error.HTTPError(
        "https://relay.example.test/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO('{"error":{"message":"不支持参数 max_tokens"}}'.encode("utf-8")),
    )
    second_error = urllib.error.HTTPError(
        "https://relay.example.test/v1/chat/completions",
        400,
        "Bad Request",
        {},
        BytesIO('{"error":{"message":"max_completion_tokens 过小"}}'.encode("utf-8")),
    )
    response = mock.Mock()
    response.__enter__ = mock.Mock(return_value=response)
    response.__exit__ = mock.Mock(return_value=False)
    response.read.return_value = b'{"id":"chatcmpl-zh"}'

    with mock.patch(
        "urllib.request.urlopen", side_effect=[first_error, second_error, response]
    ) as urlopen:
        result = _test_llm_connection(
            {
                "apiKey": "sk-relay",
                "baseUrl": "https://relay.example.test/v1",
                "model": "gpt-5-mini",
                "provider": "Custom",
            }
        )

    assert result == {"message": "LLM 连通检测通过。"}
    assert urlopen.call_count == 3
    second_payload = json.loads(urlopen.call_args_list[1].args[0].data.decode("utf-8"))
    third_payload = json.loads(urlopen.call_args_list[2].args[0].data.decode("utf-8"))
    assert second_payload["max_completion_tokens"] == 16
    assert third_payload["max_completion_tokens"] == 64


_UNSUPPORTED_MAX_TOKENS = (
    "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead."
)
_BUDGET_TOO_SMALL = "Invalid 'max_completion_tokens': integer below minimum value. Expected a value of at least 32"
_OUTPUT_LIMIT_REACHED = (
    "Could not finish the message because max_tokens or model output limit was reached. "
    "Please try again with higher max_tokens."
)


def _http_error(status: int, message: str) -> urllib.error.HTTPError:
    body = json.dumps({"error": {"message": message}}).encode("utf-8")
    return urllib.error.HTTPError("https://relay.example.test/v1/chat/completions", status, "", {}, BytesIO(body))


def _probe(replies: list[urllib.error.HTTPError]) -> tuple[dict[str, str], int]:
    with mock.patch("urllib.request.urlopen", side_effect=replies) as urlopen:
        result = _test_llm_connection(
            {
                "apiKey": "sk-relay",
                "baseUrl": "https://relay.example.test/v1",
                "model": "gpt-5-mini",
                "provider": "Custom",
            }
        )
    return result, urlopen.call_count


@pytest.mark.parametrize(
    "earlier_replies",
    [[], [_UNSUPPORTED_MAX_TOKENS], [_UNSUPPORTED_MAX_TOKENS, _BUDGET_TOO_SMALL]],
    ids=["first request", "second request", "third request"],
)
def test_llm_connection_passes_when_reasoning_uses_up_the_probe_budget(earlier_replies):
    replies = [_http_error(400, message) for message in [*earlier_replies, _OUTPUT_LIMIT_REACHED]]

    result, calls = _probe(replies)

    assert result == {"message": "LLM 连通检测通过。"}
    assert calls == len(replies)


def test_llm_connection_passes_when_a_relay_wraps_the_output_limit_reply():
    wrapped = f"litellm.BadRequestError: OpenAIException - {_OUTPUT_LIMIT_REACHED}"

    assert _probe([_http_error(400, wrapped)]) == ({"message": "LLM 连通检测通过。"}, 1)


@pytest.mark.parametrize("status", [401, 429, 500])
def test_llm_connection_still_fails_on_other_statuses_that_mention_the_output_limit(status):
    with pytest.raises(LlmModelDiscoveryHttpError) as exc_info:
        _probe([_http_error(status, _OUTPUT_LIMIT_REACHED)])

    assert exc_info.value.status_code == status


@pytest.mark.parametrize(
    "refusal",
    ["This model does not support max_tokens", "max_tokens: Extra inputs are not permitted"],
)
def test_llm_connection_switches_parameter_on_other_ways_to_refuse_max_tokens(refusal):
    response = mock.MagicMock()
    response.__enter__.return_value = response
    response.read.return_value = b'{"id":"chatcmpl-ok"}'

    result, calls = _probe([_http_error(422, refusal), response])

    assert result == {"message": "LLM 连通检测通过。"}
    assert calls == 2
