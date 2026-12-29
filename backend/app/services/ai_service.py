from __future__ import annotations

import logging
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Optional

import httpx

from app.config import settings

logger = logging.getLogger(__name__)


class AIProviderError(Exception):
    """Sanitized error raised when an AI provider call fails (never contains API keys)."""

    def __init__(self, provider: str, message: str, status_code: Optional[int] = None):
        self.provider = provider
        self.status_code = status_code
        super().__init__(f"[{provider}] {message}")


@dataclass
class AIResponse:
    text: str
    provider: str
    model: str
    latency_ms: int
    used_fallback: bool = False
    fallback_from: Optional[str] = None


class BaseAIProvider(ABC):
    name: str

    def __init__(self, api_key: str, model: str):
        self._api_key = api_key.strip()
        self.model = model.strip()

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key and self.model)

    @abstractmethod
    async def generate(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        timeout: Optional[float] = None,
        json_mode: bool = False,
    ) -> str:
        """Generate text from the provider and return the response content."""


class GeminiProvider(BaseAIProvider):
    name = "gemini"
    _BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"

    async def generate(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        timeout: Optional[float] = None,
        json_mode: bool = False,
    ) -> str:
        if not self.is_configured:
            raise AIProviderError(self.name, "API key or model is not configured.")

        url = f"{self._BASE_URL}/{self.model}:generateContent"
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self._api_key,
        }
        payload: dict = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        }
        if system_prompt:
            payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}
        if json_mode:
            payload["generationConfig"] = {"responseMimeType": "application/json"}

        req_timeout = timeout or settings.ai_timeout_seconds
        try:
            async with httpx.AsyncClient(timeout=req_timeout) as client:
                response = await client.post(url, headers=headers, json=payload)
        except httpx.TimeoutException:
            raise AIProviderError(self.name, f"Request timed out after {req_timeout}s.")
        except httpx.RequestError as exc:
            raise AIProviderError(self.name, f"Network error: {type(exc).__name__}.")

        if response.status_code >= 400:
            detail = _extract_error_message(response)
            raise AIProviderError(
                self.name,
                f"HTTP {response.status_code}: {detail}",
                status_code=response.status_code,
            )

        try:
            data = response.json()
            candidates = data.get("candidates") or []
            parts = candidates[0]["content"]["parts"]
            text = "".join(p.get("text", "") for p in parts).strip()
        except (ValueError, KeyError, IndexError, TypeError):
            raise AIProviderError(self.name, "Unexpected response format from API.")

        if not text:
            raise AIProviderError(self.name, "Received empty response from API.")
        return text


class GroqProvider(BaseAIProvider):
    name = "groq"
    _ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"

    async def generate(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        timeout: Optional[float] = None,
        json_mode: bool = False,
    ) -> str:
        if not self.is_configured:
            raise AIProviderError(self.name, "API key or model is not configured.")

        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self._api_key}",
        }
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        payload: dict = {
            "model": self.model,
            "messages": messages,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        req_timeout = timeout or settings.ai_timeout_seconds
        try:
            async with httpx.AsyncClient(timeout=req_timeout) as client:
                response = await client.post(self._ENDPOINT, headers=headers, json=payload)
                # Some Groq models occasionally reject strict json_object formatting with HTTP 400.
                # Retry once without response_format; callers still strictly parse and validate JSON.
                if json_mode and response.status_code == 400 and "failed to validate json" in response.text.lower():
                    payload.pop("response_format", None)
                    response = await client.post(self._ENDPOINT, headers=headers, json=payload)
        except httpx.TimeoutException:
            raise AIProviderError(self.name, f"Request timed out after {req_timeout}s.")
        except httpx.RequestError as exc:
            raise AIProviderError(self.name, f"Network error: {type(exc).__name__}.")

        if response.status_code >= 400:
            detail = _extract_error_message(response)
            raise AIProviderError(
                self.name,
                f"HTTP {response.status_code}: {detail}",
                status_code=response.status_code,
            )

        try:
            data = response.json()
            text = data["choices"][0]["message"]["content"].strip()
        except (ValueError, KeyError, IndexError, TypeError, AttributeError):
            raise AIProviderError(self.name, "Unexpected response format from API.")

        if not text:
            raise AIProviderError(self.name, "Received empty response from API.")
        return text


def _extract_error_message(response: httpx.Response) -> str:
    """Safely extract a short error message from a provider JSON error body."""
    try:
        body = response.json()
        err = body.get("error")
        if isinstance(err, dict):
            msg = err.get("message") or err.get("status") or "API error"
            return str(msg)[:200]
        if isinstance(err, str):
            return err[:200]
    except ValueError:
        pass
    return response.reason_phrase or "Request failed"


class AIService:
    """Modular AI router supporting Gemini (nutrition) and Groq (assistant) with fallback."""

    def __init__(self) -> None:
        self._providers: dict[str, BaseAIProvider] = {
            "gemini": GeminiProvider(
                api_key=settings.gemini_api_key,
                model=settings.gemini_model,
            ),
            "groq": GroqProvider(
                api_key=settings.groq_api_key,
                model=settings.groq_model,
            ),
        }

    def get_status(self) -> dict:
        return {
            "nutrition_provider": settings.ai_nutrition_provider.lower(),
            "assistant_provider": settings.ai_assistant_provider.lower(),
            "fallback_enabled": settings.ai_fallback_enabled,
            "timeout_seconds": settings.ai_timeout_seconds,
            "providers": {
                name: {
                    "configured": provider.is_configured,
                    "model": provider.model,
                }
                for name, provider in self._providers.items()
            },
        }

    def _get_fallback_name(self, primary_name: str) -> Optional[str]:
        for name in self._providers:
            if name != primary_name:
                return name
        return None

    async def generate_nutrition(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        json_mode: bool = False,
        timeout: Optional[float] = None,
    ) -> AIResponse:
        """Route personalized nutrition & meal plan requests (default primary: Gemini)."""
        primary = settings.ai_nutrition_provider.lower()
        return await self.generate_with_provider(
            primary,
            prompt=prompt,
            system_prompt=system_prompt,
            allow_fallback=settings.ai_fallback_enabled,
            json_mode=json_mode,
            timeout=timeout,
        )

    async def generate_assistant(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        json_mode: bool = False,
        timeout: Optional[float] = None,
    ) -> AIResponse:
        """Route fast recipe suggestions & general food assistant requests (default primary: Groq)."""
        primary = settings.ai_assistant_provider.lower()
        return await self.generate_with_provider(
            primary,
            prompt=prompt,
            system_prompt=system_prompt,
            allow_fallback=settings.ai_fallback_enabled,
            json_mode=json_mode,
            timeout=timeout,
        )

    async def generate_with_provider(
        self,
        provider_name: str,
        prompt: str,
        system_prompt: Optional[str] = None,
        allow_fallback: bool = True,
        json_mode: bool = False,
        timeout: Optional[float] = None,
    ) -> AIResponse:
        key = provider_name.lower()
        if key not in self._providers:
            raise AIProviderError(key, f"Unsupported provider '{provider_name}'.")

        primary = self._providers[key]
        start = time.perf_counter()
        try:
            text = await primary.generate(
                prompt=prompt,
                system_prompt=system_prompt,
                timeout=timeout,
                json_mode=json_mode,
            )
            latency_ms = int((time.perf_counter() - start) * 1000)
            logger.info("AI call succeeded provider=%s model=%s latency_ms=%d", primary.name, primary.model, latency_ms)
            return AIResponse(
                text=text,
                provider=primary.name,
                model=primary.model,
                latency_ms=latency_ms,
            )
        except AIProviderError as primary_err:
            logger.warning(
                "AI primary provider failed provider=%s status=%s error=%s",
                primary.name,
                primary_err.status_code,
                str(primary_err),
            )
            if not allow_fallback:
                raise

            fallback_name = self._get_fallback_name(key)
            if not fallback_name:
                raise

            fallback = self._providers[fallback_name]
            logger.info("Attempting AI fallback provider=%s from=%s", fallback.name, primary.name)
            fb_start = time.perf_counter()
            try:
                text = await fallback.generate(
                    prompt=prompt,
                    system_prompt=system_prompt,
                    timeout=timeout,
                    json_mode=json_mode,
                )
                latency_ms = int((time.perf_counter() - fb_start) * 1000)
                logger.info(
                    "AI fallback succeeded provider=%s model=%s latency_ms=%d",
                    fallback.name,
                    fallback.model,
                    latency_ms,
                )
                return AIResponse(
                    text=text,
                    provider=fallback.name,
                    model=fallback.model,
                    latency_ms=latency_ms,
                    used_fallback=True,
                    fallback_from=primary.name,
                )
            except AIProviderError as fb_err:
                logger.error("AI fallback provider failed provider=%s error=%s", fallback.name, str(fb_err))
                raise AIProviderError(
                    "all",
                    f"Primary failed ({primary_err}); fallback failed ({fb_err})",
                ) from fb_err


_ai_service: Optional[AIService] = None


def get_ai_service() -> AIService:
    """Returns a singleton AIService instance."""
    global _ai_service
    if _ai_service is None:
        _ai_service = AIService()
    return _ai_service
