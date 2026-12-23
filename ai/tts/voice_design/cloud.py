"""Bounded, single-attempt transport for billable design requests."""

import json
from typing import Any

import requests

from sdk.exception import AppError


class CloudVoiceDesign:
    def __init__(self, *, base_url: str, api_key: str):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key

    def _http_error(self, response: requests.Response) -> AppError:
        if response.status_code in (401, 403):
            return AppError("voice_design.auth")
        if response.status_code == 429:
            return AppError("voice_design.quota")
        return AppError("voice_design.provider", http_status=502)

    def post(self, path: str, headers: dict[str, str], body: dict[str, Any]) -> dict[str, Any]:
        try:
            with requests.post(
                self.base_url + path,
                json=body,
                headers=headers,
                timeout=(10, 90),
                allow_redirects=False,
                stream=True,
            ) as response:
                if response.status_code != 200:
                    raise self._http_error(response)
                raw = bytearray()
                for chunk in response.iter_content(65536):
                    if len(raw) + len(chunk) > 16 * 1024 * 1024:
                        raise AppError("voice_design.audio")
                    raw.extend(chunk)
                result = json.loads(raw)
        except requests.RequestException:
            raise AppError("voice_design.network", http_status=502) from None
        except (ValueError, RecursionError):
            raise AppError("voice_design.audio") from None
        if not isinstance(result, dict):
            raise AppError("voice_design.audio")
        return result
