from openai import AsyncOpenAI

from app import settings_store as settings
from app.ai import ConfigError

_client: AsyncOpenAI | None = None
_client_key: str | None = None


def _get_client() -> AsyncOpenAI:
    global _client, _client_key
    key = settings.get("openai_api_key")
    if not key:
        raise ConfigError("OpenAI API kaliti ulanmagan. Admin paneldan kiriting.")
    if _client is None or _client_key != key:
        _client = AsyncOpenAI(api_key=key)
        _client_key = key
    return _client


async def chat(messages: list[dict], max_tokens: int = 500) -> str:
    client = _get_client()
    resp = await client.chat.completions.create(
        model=settings.get("openai_model"),
        messages=messages,
        max_completion_tokens=max_tokens,
    )
    return (resp.choices[0].message.content or "").strip()


async def ping() -> str:
    return await chat([{"role": "user", "content": "Say OK"}], max_tokens=5)
