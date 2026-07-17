// window.DRTts.speak(text, settings, onWordBoundary) / .pause() / .resume() / .stop()
// / .isSpeaking() / .isPaused() / .getAvailableVoices()
//
// Primary path: sends text to the Flask backend, which uses Microsoft Edge's
// free neural TTS engine (edge-tts) for natural-sounding speech and returns
// real per-word timing data. onWordBoundary is called with a WORD INDEX
// (not a character offset) matching the word's position in `text.split(' ')`.
//
// Fallback path: if the backend is unreachable, falls back to the browser's
// built-in Web Speech API so read-aloud never fully breaks.

(function () {
  const DRTts = {};
  let currentAudio = null;
  let highlightRAF = null;
  let speaking = false;
  let mode = null; // "audio" | "speech" | null

  const CURATED_VOICES = [
    { name: "en-US-JennyNeural", lang: "en-US", label: "Jenny (US, female)" },
    { name: "en-US-GuyNeural", lang: "en-US", label: "Guy (US, male)" },
    { name: "en-US-AriaNeural", lang: "en-US", label: "Aria (US, female)" },
    { name: "en-GB-SoniaNeural", lang: "en-GB", label: "Sonia (UK, female)" },
    { name: "en-GB-RyanNeural", lang: "en-GB", label: "Ryan (UK, male)" },
    { name: "en-IN-NeerjaNeural", lang: "en-IN", label: "Neerja (India, female)" },
    { name: "en-IN-PrabhatNeural", lang: "en-IN", label: "Prabhat (India, male)" }
  ];

  DRTts.getAvailableVoices = function () {
    return Promise.resolve(CURATED_VOICES);
  };

  DRTts.isSpeaking = function () {
    return speaking;
  };

  DRTts.isPaused = function () {
    if (mode === "audio" && currentAudio) return currentAudio.paused && speaking;
    if (mode === "speech" && window.speechSynthesis) return speechSynthesis.paused;
    return false;
  };

  DRTts.pause = function () {
    if (mode === "audio" && currentAudio) currentAudio.pause();
    else if (mode === "speech" && window.speechSynthesis) speechSynthesis.pause();
  };

  DRTts.resume = function () {
    if (mode === "audio" && currentAudio) currentAudio.play();
    else if (mode === "speech" && window.speechSynthesis) speechSynthesis.resume();
  };

  DRTts.stop = function () {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = "";
      currentAudio = null;
    }
    if (highlightRAF) {
      cancelAnimationFrame(highlightRAF);
      highlightRAF = null;
    }
    if (window.speechSynthesis && speechSynthesis.speaking) {
      speechSynthesis.cancel();
    }
    speaking = false;
    mode = null;
  };

  function rateSettingToEdgeRate(rate) {
    // settings.drTtsRate is a 0.5-1.5 slider (1.0 = normal speed).
    const pct = Math.round(((rate ?? 1.0) - 1) * 100);
    return `${pct >= 0 ? "+" : ""}${pct}%`;
  }

  const BACKEND_RESPONSE_TIMEOUT_MS = 8000;

  DRTts.speak = function (text, settings, onWordBoundary) {
    DRTts.stop();
    speaking = true;

    const voice = (settings.drTtsVoice && settings.drTtsVoice !== "default")
      ? settings.drTtsVoice
      : "en-US-JennyNeural";
    const rate = rateSettingToEdgeRate(settings.drTtsRate);

    if (!chrome?.runtime?.sendMessage) {
      fallbackBrowserSpeak(text, settings, onWordBoundary);
      return;
    }

    // The MV3 background service worker can be suspended for inactivity
    // between paragraphs (nothing for it to do while audio plays), and
    // sendMessage's callback then sometimes never fires at all — no error,
    // no response, just silence. Without a timeout, `speaking` stays stuck
    // `true` forever and the read-aloud loop hangs mid-article. This
    // guarantees we always move on, even if the callback is lost.
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      console.warn("DRTts: backend response timed out, falling back to browser TTS.");
      fallbackBrowserSpeak(text, settings, onWordBoundary);
    }, BACKEND_RESPONSE_TIMEOUT_MS);

    chrome.runtime.sendMessage(
      { type: "DR_TTS_REQUEST", text, voice, rate },
      (response) => {
        if (settled) return; // the timeout fallback already ran
        settled = true;
        clearTimeout(timeoutId);

        if (chrome.runtime.lastError || !response || !response.success) {
          console.warn(
            "DRTts: neural voice backend unavailable, falling back to browser TTS.",
            response?.error || chrome.runtime.lastError?.message
          );
          fallbackBrowserSpeak(text, settings, onWordBoundary);
          return;
        }
        playAudioWithHighlight(response.audioBase64, response.words, text, onWordBoundary);
      }
    );
  };

  function playAudioWithHighlight(audioBase64, words, sourceText, onWordBoundary) {
    const audio = new Audio(`data:audio/mpeg;base64,${audioBase64}`);
    currentAudio = audio;
    mode = "audio";

    // Map edge-tts's returned word list 1:1 onto the caller's own word
    // splitting, by index, so highlighting stays correct even if edge-tts
    // tokenizes punctuation slightly differently.
    const sourceWords = sourceText.split(/\s+/).filter(Boolean);

    function tick() {
      if (!currentAudio) return;
      const currentMs = audio.currentTime * 1000;
      let activeIndex = -1;
      for (let i = 0; i < words.length; i++) {
        if (words[i].offset_ms <= currentMs) activeIndex = i;
        else break;
      }
      if (activeIndex >= 0 && activeIndex < sourceWords.length && typeof onWordBoundary === "function") {
        onWordBoundary(activeIndex);
      }
      highlightRAF = requestAnimationFrame(tick);
    }

    audio.addEventListener("play", () => {
      if (!highlightRAF) highlightRAF = requestAnimationFrame(tick);
    });
    audio.addEventListener("pause", () => {
      if (highlightRAF) {
        cancelAnimationFrame(highlightRAF);
        highlightRAF = null;
      }
    });
    audio.addEventListener("ended", () => {
      DRTts.stop();
    });
    audio.addEventListener("error", () => {
      DRTts.stop();
    });
    audio.play().catch(() => {
      speaking = false;
    });
  }

  function fallbackBrowserSpeak(text, settings, onWordBoundary) {
    if (!window.speechSynthesis) {
      speaking = false;
      return;
    }
    mode = "speech";
    const words = text.split(/\s+/).filter(Boolean);
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = settings.drTtsRate ?? 1.0;

    utterance.addEventListener("boundary", (event) => {
      if (event.name !== "word") return;
      // Convert the browser's character offset into a word index so the
      // caller's contract (word index) stays identical to the primary path.
      const upTo = text.slice(0, event.charIndex);
      const wordIndex = upTo.trim().length ? upTo.trim().split(/\s+/).length : 0;
      if (typeof onWordBoundary === "function") onWordBoundary(Math.min(wordIndex, words.length - 1));
    });
    utterance.addEventListener("end", () => {
      speaking = false;
      mode = null;
    });
    speechSynthesis.speak(utterance);
  }

  window.DRTts = DRTts;
})();
