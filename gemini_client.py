import json
import os

import google.generativeai as genai

PROMPT_TEMPLATE = (
    "Rewrite the following text in plain, simple English. Use short sentences. "
    "One idea per sentence. Avoid complex or rare words. Keep the original meaning "
    "exactly. Do not add commentary, only output the rewritten text.\n\nText: {text}"
)

SUMMARY_PROMPT_TEMPLATE = (
    "You are creating a point-wise summary of a webpage for a reader with "
    "dyslexia. The content below is plain text extracted from the page; "
    "section headings (if any) are marked with a leading '## '. "
    "For each section, write 3-6 short, simple bullet points capturing the "
    "key ideas. Use short sentences and plain, everyday words. Ignore any "
    "navigation menus, ads, or footer-like boilerplate if you can tell they "
    "are not part of the main content. If the content has no clear section "
    "headings, return a single section titled \"Summary\".\n\n"
    "Return ONLY valid JSON, no markdown fences, no commentary, in exactly "
    "this shape:\n"
    '[{{"heading": "Section Heading", "points": ["point one", "point two"]}}]'
    "\n\nContent:\n{text}"
)

GLOSSARY_PROMPT_TEMPLATE = (
    "You are helping a reader with dyslexia understand a webpage. From the "
    "text below, pick up to {max_words} words or short phrases that are "
    "genuinely difficult (uncommon, technical, or long/complex) — skip "
    "ordinary everyday words. For each, give a very short, simple, one-sentence "
    "definition a child could understand.\n\n"
    "Return ONLY valid JSON, no markdown fences, no commentary, in exactly "
    "this shape:\n"
    '[{{"word": "example", "definition": "a short simple meaning"}}]'
    "\n\nText:\n{text}"
)

_model = None


def _get_model():
    global _model
    if _model is None:
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not set")
        genai.configure(api_key=api_key)
        _model = genai.GenerativeModel("gemini-2.5-flash")
    return _model


def simplify_text(text: str) -> str:
    if not text or not text.strip():
        raise ValueError("text must not be empty")
    model = _get_model()
    prompt = PROMPT_TEMPLATE.format(text=text)
    response = model.generate_content(prompt)
    if not response or not response.text:
        raise RuntimeError("Gemini returned an empty response")
    return response.text.strip()


def _strip_code_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text
        if text.endswith("```"):
            text = text.rsplit("```", 1)[0]
    return text.strip()


def _generate_json(prompt: str):
    model = _get_model()
    response = model.generate_content(
        prompt,
        generation_config=genai.types.GenerationConfig(response_mime_type="application/json"),
    )
    if not response or not response.text:
        raise RuntimeError("Gemini returned an empty response")
    return json.loads(_strip_code_fences(response.text))


def summarize_page(text: str):
    if not text or not text.strip():
        raise ValueError("text must not be empty")
    # Gemini has a large context window, but keep requests bounded so this
    # stays fast and cheap even on very long articles.
    truncated = text[:20000]
    prompt = SUMMARY_PROMPT_TEMPLATE.format(text=truncated)
    sections = _generate_json(prompt)
    if not isinstance(sections, list):
        raise RuntimeError("Unexpected summary format from Gemini")
    return sections


def extract_glossary(text: str, max_words: int = 12):
    if not text or not text.strip():
        raise ValueError("text must not be empty")
    truncated = text[:20000]
    prompt = GLOSSARY_PROMPT_TEMPLATE.format(text=truncated, max_words=max_words)
    words = _generate_json(prompt)
    if not isinstance(words, list):
        raise RuntimeError("Unexpected glossary format from Gemini")
    return words
