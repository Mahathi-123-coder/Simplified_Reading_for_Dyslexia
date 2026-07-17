import os
import google.generativeai as genai

PROMPT_TEMPLATE = (
    "Rewrite the following text in plain, simple English. Use short sentences. "
    "One idea per sentence. Avoid complex or rare words. Keep the original meaning "
    "exactly. Do not add commentary, only output the rewritten text.\n\nText: {text}"
)

_model = None


def _get_model():
    global _model
    if _model is None:
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not set")
        genai.configure(api_key=api_key)
        _model = genai.GenerativeModel("gemini-1.5-flash")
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
