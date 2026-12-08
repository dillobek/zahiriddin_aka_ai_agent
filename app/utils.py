def split_text(text: str, limit: int = 4000) -> list[str]:
    """Telegram 4096 belgi chegarasi uchun matnni bo'laklarga ajratadi (iloji boricha qator bo'yicha)."""
    text = text or ""
    chunks: list[str] = []
    while len(text) > limit:
        cut = text.rfind("\n", 0, limit)
        if cut < limit // 2:
            cut = text.rfind(" ", 0, limit)
        if cut < limit // 2:
            cut = limit
        chunks.append(text[:cut])
        text = text[cut:].lstrip("\n")
    if text or not chunks:
        chunks.append(text or "—")
    return chunks
