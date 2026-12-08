from anthropic import AsyncAnthropic

from app import settings_store as settings
from app.ai import ConfigError, claude_cli

_client: AsyncAnthropic | None = None
_client_key: str | None = None


def _get_client() -> AsyncAnthropic:
    global _client, _client_key
    key = settings.get("anthropic_api_key")
    if not key:
        raise ConfigError("Anthropic (Claude) API kaliti ulanmagan. Admin paneldan kiriting.")
    if _client is None or _client_key != key:
        _client = AsyncAnthropic(api_key=key)
        _client_key = key
    return _client


def uses_subscription() -> bool:
    return settings.get("claude_backend") != "api"


async def ask(system: str, messages: list[dict], max_tokens: int | None = None) -> str:
    if uses_subscription():
        return await claude_cli.ask(system, messages)
    client = _get_client()
    if max_tokens is None:
        try:
            max_tokens = int(settings.get("claude_max_tokens"))
        except ValueError:
            max_tokens = 4096
    resp = await client.messages.create(
        model=settings.get("claude_model"),
        max_tokens=max_tokens,
        system=system,
        messages=messages,
    )
    return "".join(block.text for block in resp.content if block.type == "text").strip()


async def ping() -> str:
    return await ask("Answer with one word.", [{"role": "user", "content": "Say OK"}], max_tokens=10)
