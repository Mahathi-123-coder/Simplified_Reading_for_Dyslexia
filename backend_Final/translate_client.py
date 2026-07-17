from deep_translator import GoogleTranslator

# Curated common target languages for the language picker dropdown.
SUPPORTED_LANGUAGES = {
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "hi": "Hindi",
    "ta": "Tamil",
    "zh-CN": "Chinese (Simplified)",
    "ar": "Arabic",
    "pt": "Portuguese",
    "ja": "Japanese",
    "ru": "Russian",
}


def translate_text(text: str, target_lang: str) -> str:
    if not text or not text.strip():
        raise ValueError("text must not be empty")
    if target_lang not in SUPPORTED_LANGUAGES:
        raise ValueError(f"Unsupported target language: {target_lang}")

    # The free Google Translate web endpoint caps request size; chunk long
    # text on paragraph boundaries and translate each piece separately.
    max_chunk = 4500
    chunks = []
    remaining = text
    while len(remaining) > max_chunk:
        split_idx = remaining.rfind("\n", 0, max_chunk)
        if split_idx == -1:
            split_idx = remaining.rfind(" ", 0, max_chunk)
        if split_idx == -1:
            split_idx = max_chunk
        chunks.append(remaining[:split_idx])
        remaining = remaining[split_idx:]
    if remaining:
        chunks.append(remaining)

    translator = GoogleTranslator(source="auto", target=target_lang)
    translated_chunks = [translator.translate(chunk) or "" for chunk in chunks]
    return "".join(translated_chunks).strip()
