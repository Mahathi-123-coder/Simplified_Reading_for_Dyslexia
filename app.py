import base64

from flask import Flask, request, jsonify
from flask_cors import CORS
from dotenv import load_dotenv

from gemini_client import simplify_text, summarize_page, extract_glossary
from tts_client import synthesize_speech
from pdf_client import build_summary_pdf
from translate_client import translate_text, SUPPORTED_LANGUAGES

load_dotenv()

app = Flask(__name__)
CORS(app)


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"})


@app.route("/simplify", methods=["POST"])
def simplify():
    data = request.get_json(silent=True) or {}
    text = data.get("text", "")

    if not text.strip():
        return jsonify({"error": "text field is required and cannot be empty"}), 400

    try:
        simplified = simplify_text(text)
        return jsonify({"simplified": simplified})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": f"Simplification failed: {e}"}), 500


@app.route("/tts", methods=["POST"])
def tts():
    data = request.get_json(silent=True) or {}
    text = data.get("text", "")
    voice = data.get("voice")
    rate = data.get("rate")

    if not text.strip():
        return jsonify({"error": "text field is required and cannot be empty"}), 400

    try:
        audio_base64, words = synthesize_speech(text, voice=voice, rate=rate)
        return jsonify({"audio_base64": audio_base64, "words": words})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": f"TTS failed: {e}"}), 500


@app.route("/summarize", methods=["POST"])
def summarize():
    data = request.get_json(silent=True) or {}
    text = data.get("text", "")

    if not text.strip():
        return jsonify({"error": "text field is required and cannot be empty"}), 400

    try:
        sections = summarize_page(text)
        return jsonify({"sections": sections})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": f"Summarize failed: {e}"}), 500


@app.route("/glossary", methods=["POST"])
def glossary():
    data = request.get_json(silent=True) or {}
    text = data.get("text", "")

    if not text.strip():
        return jsonify({"error": "text field is required and cannot be empty"}), 400

    try:
        words = extract_glossary(text)
        return jsonify({"words": words})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": f"Glossary failed: {e}"}), 500


@app.route("/export-summary-pdf", methods=["POST"])
def export_summary_pdf():
    data = request.get_json(silent=True) or {}
    sections = data.get("sections")
    title = data.get("title") or "Page Summary"

    if not sections or not isinstance(sections, list):
        return jsonify({"error": "sections field is required and must be a non-empty list"}), 400

    try:
        pdf_bytes = build_summary_pdf(sections, title=title)
        return jsonify({"pdf_base64": base64.b64encode(pdf_bytes).decode("utf-8")})
    except Exception as e:
        return jsonify({"error": f"PDF export failed: {e}"}), 500


@app.route("/translate", methods=["POST"])
def translate():
    data = request.get_json(silent=True) or {}
    text = data.get("text", "")
    target_lang = data.get("target_lang", "")

    if not text.strip():
        return jsonify({"error": "text field is required and cannot be empty"}), 400

    try:
        translated = translate_text(text, target_lang)
        return jsonify({"translated": translated})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": f"Translate failed: {e}"}), 500


@app.route("/languages", methods=["GET"])
def languages():
    return jsonify({"languages": SUPPORTED_LANGUAGES})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
