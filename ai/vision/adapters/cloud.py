"""Base of the vision adapters that send the image to a provider's API."""

from __future__ import annotations

from abc import abstractmethod
from typing import Any

from ai.vision.usage_metering import report_vision_usage
from ai.vision.vision_adapter import VisionAdapter


class CloudVisionAdapter(VisionAdapter):
    """Sends one request per image and reports its usage, so no adapter can forget to."""

    provider = ""

    def describe(self, image_bytes: bytes, prompt: str) -> str:
        response = self._request(image_bytes, str(prompt or "Describe this image accurately."))
        report_vision_usage(self, response)
        return self._text(response)

    @abstractmethod
    def _request(self, image_bytes: bytes, prompt: str) -> Any:
        """Send the image and return the provider's raw response."""

    @abstractmethod
    def _text(self, response: Any) -> str:
        """Read the description out of that response."""


__all__ = ["CloudVisionAdapter"]
