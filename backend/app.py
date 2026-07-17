from flask import Flask, request, jsonify
from flask_cors import CORS
from dotenv import load_dotenv

from gemini_client import simplify_text
from tts_client import synthesize_speech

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


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
