import { sharedAudioContext } from "./audio-context";
import { VoiceActivity, VOICE_SAMPLE_MS } from "./voice-activity";
import type { ListeningCallbacks } from "./hands-free";

const MIME_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];
const WAIT_WINDOW_MS = 15000;
const MAX_SPEECH_MS = 25000;

export function speechBackupSupported() {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    !!(window.AudioContext || (window as Window & { webkitAudioContext?: unknown }).webkitAudioContext);
}

export function canUseSpeechBackup(code?: string) {
  return speechBackupSupported() && !!code &&
    ["network", "service-not-allowed", "sound-without-words", "recognition-ended", "start-timeout", "start-failed", "recognition-unresponsive", "aborted"].includes(code);
}

// Capture is scoped to a single listening turn. Silent clips are discarded,
// all tracks stop before transcription, and cancelling also aborts the upload.
export async function listenRecordedAnswer(callbacks: ListeningCallbacks, signal: AbortSignal, silenceMs: number) {
  const diagnostic = (event: string, detail?: string) => callbacks.onDiagnostic?.({ event, detail });
  let stream: MediaStream | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined;
  let recorder: MediaRecorder | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  let reconnects = 0;
  const activity = new VoiceActivity();
  let hearing = false;
  let mutedSince: number | undefined;
  let context: AudioContext | undefined;
  function detachCapture() {
    clearInterval(interval);
    source?.disconnect();
    analyser?.disconnect();
    source = undefined; analyser = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    callbacks.onLevel?.(0);
    callbacks.onSpeaking(false);
  }
  function discard() {
    clearTimeout(deadline);
    if (recorder) {
      recorder.ondataavailable = null; recorder.onstop = null; recorder.onerror = null;
      if (recorder.state !== "inactive") {
        try { recorder.stop(); } catch { /* Already stopped by the browser. */ }
      }
      recorder = undefined;
    }
    detachCapture();
  }
  function finish(message?: string) {
    if (finished) return;
    finished = true;
    discard();
    signal.removeEventListener("abort", cancel);
    callbacks.onStatus?.("idle");
    if (message && !signal.aborted) callbacks.onError(message);
  }
  function cancel() { diagnostic("backup-cancelled"); finish(); }
  function fail(message: string) { diagnostic("backup-error"); finish(message); }
  async function transcribe(audio: Blob, extension: string) {
    if (finished || signal.aborted) return;
    if (!audio.size) { fail("No audio was captured. Tap Speak to try again."); return; }
    callbacks.onStatus?.("transcribing");
    diagnostic("backup-transcribing");
    const form = new FormData();
    form.set("audio", audio, `answer.${extension}`);
    form.set("guardianAcknowledged", "true");
    try {
      const response = await fetch("/api/transcribe", { method: "POST", body: form, signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
      if (!response.ok) throw new Error("Speech backup is unavailable. Tap Speak to try again or type your answer.");
      const result = await response.json() as { text?: unknown };
      if (finished || signal.aborted) return;
      const text = typeof result.text === "string" ? result.text.trim().slice(0, 1000) : "";
      diagnostic(text ? "backup-answer-ready" : "backup-empty");
      if (!text) { void acquire(); return; }
      callbacks.onText(text);
      finish();
      callbacks.onComplete(text);
    } catch (error) {
      if (!finished && !signal.aborted) fail(error instanceof Error ? error.message : "Could not understand the answer. Please try again.");
    }
  }
  function reconnect() {
    if (++reconnects > 2) { fail("The microphone could not reconnect. Tap Speak to try again."); return; }
    diagnostic("backup-reconnecting");
    discard();
    void acquire();
  }
  function recordWindow() {
    if (finished || !stream) return;
    const chunks: Blob[] = [];
    const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    const current = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64000 });
    recorder = current;
    let stoppedByApp = false;
    let submit = false;
    current.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    current.onerror = () => { if (!finished && recorder === current) reconnect(); };
    current.onstop = () => {
      if (finished || recorder !== current) return;
      clearTimeout(deadline);
      recorder = undefined;
      if (!stoppedByApp) { reconnect(); return; }
      if (submit) {
        const type = current.mimeType.split(";")[0] || mimeType?.split(";")[0] || "audio/webm";
        const extension = type === "audio/mp4" ? "mp4" : type === "audio/ogg" ? "ogg" : "webm";
        void transcribe(new Blob(chunks, { type }), extension);
      } else {
        // No speech in this window. Keep the microphone open but discard silence.
        try { recordWindow(); } catch { fail("Tap Speak to reconnect the microphone."); }
      }
    };
    const opened = performance.now();
    activity.resetAnswer();
    hearing = false;
    const samples = new Float32Array(analyser!.fftSize);
    current.start();
    const stop = (send: boolean) => {
      clearInterval(interval);
      stoppedByApp = true;
      submit = send;
      deadline = setTimeout(() => fail("Audio capture could not finish. Tap Speak to reconnect."), 4000);
      try { current.stop(); } catch { reconnect(); return; }
      if (send) {
        // Stop capture immediately; the recorder emits its final blob asynchronously.
        // Preserve the stop deadline while waiting for that event.
        detachCapture();
        callbacks.onStatus?.("transcribing");
      }
    };
    interval = setInterval(() => {
      if (finished) return;
      const now = performance.now();
      const tracks = stream?.getTracks() || [];
      if (tracks.some((track) => track.muted)) mutedSince ??= now;
      else mutedSince = undefined;
      if (tracks.some((track) => track.readyState === "ended") ||
          (mutedSince !== undefined && now - mutedSince > 4000) || context?.state !== "running") {
        reconnect();
        return;
      }
      analyser!.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
      activity.sample(rms, now);
      callbacks.onLevel?.(Math.min(1, rms * 12));
      const active = activity.speaking(now);
      if (active !== hearing) { hearing = active; callbacks.onSpeaking(active); }
      if (activity.quietFor(now, silenceMs) ||
          (activity.firstSpeechAt !== undefined && now - activity.firstSpeechAt >= MAX_SPEECH_MS)) stop(true);
      else if (now - opened >= WAIT_WINDOW_MS && !active && !activity.hasSpeech) stop(false);
    }, VOICE_SAMPLE_MS);
  }
  async function acquire() {
    if (finished || signal.aborted) return;
    callbacks.onStatus?.(reconnects ? "reconnecting" : "starting");
    mutedSince = undefined;
    let acquired: MediaStream | undefined;
    try {
      context = sharedAudioContext();
      if (!context || !speechBackupSupported()) throw new Error("Speech backup is unavailable in this browser.");
      deadline = setTimeout(() => fail("Microphone permission is still waiting. Tap Speak after allowing access."), 15000);
      acquired = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 } });
      if (finished) { acquired.getTracks().forEach((track) => track.stop()); return; }
      stream = acquired;
      clearTimeout(deadline);
      deadline = setTimeout(() => fail("Microphone audio is paused. Tap Speak to reconnect."), 4000);
      if (context.state !== "running") await context.resume();
      clearTimeout(deadline);
      if (finished) return;
      if (context.state !== "running") throw new Error("Microphone audio is paused. Tap Speak to reconnect.");
      analyser = context.createAnalyser(); analyser.fftSize = 2048;
      source = context.createMediaStreamSource(stream); source.connect(analyser);
      recordWindow();
      callbacks.onStatus?.("listening"); diagnostic("backup-listening");
    } catch {
      fail("Could not start speech backup. Allow microphone access, then tap Speak to try again.");
    }
  }
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) { cancel(); return; }
  await acquire();
}
