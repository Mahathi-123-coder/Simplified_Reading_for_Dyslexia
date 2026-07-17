import asyncio
import base64

import edge_tts

DEFAULT_VOICE = "en-US-JennyNeural"


async def _synthesize(text: str, voice: str, rate: str):
    # boundary="WordBoundary" is required — edge-tts defaults to
    # SentenceBoundary, which silently produces zero per-word timing data.
    communicate = edge_tts.Communicate(text, voice=voice, rate=rate, boundary="WordBoundary")
    audio_bytes = bytearray()
    words = []

    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio_bytes.extend(chunk["data"])
        elif chunk["type"] == "WordBoundary":
            # offset/duration come back in 100-nanosecond units.
            words.append({
                "text": chunk["text"],
                "offset_ms": chunk["offset"] / 10000,
                "duration_ms": chunk["duration"] / 10000,
            })

    return bytes(audio_bytes), words


def synthesize_speech(text: str, voice: str = DEFAULT_VOICE, rate: str = "+0%"):
    if not text or not text.strip():
        raise ValueError("text must not be empty")

    audio_bytes, words = asyncio.run(_synthesize(text, voice or DEFAULT_VOICE, rate or "+0%"))

    if not audio_bytes:
        raise RuntimeError("edge-tts returned no audio (check voice name and network access)")

    return base64.b64encode(audio_bytes).decode("utf-8"), words
