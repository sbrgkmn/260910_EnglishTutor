import { BrowserSpeechToText } from "./browser";
import { sharedAudioContext } from "./audio-context";
import { VoiceActivity, VOICE_SAMPLE_MS } from "./voice-activity";
import type { SpeechInputSession, SpeechToTextService } from "./types";

export const SILENCE_MS = 3000;
export type MicrophoneStatus = "idle" | "starting" | "listening" | "reconnecting" | "transcribing";
export type MicrophoneDiagnostic = { event: string; detail?: string };
export class SilenceGate {
  private lastActivity: number | null = null;
  constructor(private readonly silenceMs = SILENCE_MS) {}
  activity(now: number) { this.lastActivity = now; }
  ready(now: number, text: string) {
    return !!text.trim() && this.lastActivity !== null && now - this.lastActivity >= this.silenceMs;
  }
}
export function handsFreeSupported() {
  return typeof window !== "undefined" &&
    !!(window.AudioContext || (window as Window & { webkitAudioContext?: unknown }).webkitAudioContext) &&
    !!navigator.mediaDevices?.getUserMedia && new BrowserSpeechToText().supported();
}
export type ListeningCallbacks = {
  onText(text: string): void;
  onSpeaking(speaking: boolean): void;
  onComplete(text: string): void;
  onError(message: string, code?: string): void;
  onStatus?(status: MicrophoneStatus): void;
  onLevel?(level: number): void;
  onDiagnostic?(event: MicrophoneDiagnostic): void;
};
export async function listenHandsFree(
  callbacks: ListeningCallbacks,
  signal: AbortSignal,
  input: SpeechToTextService = new BrowserSpeechToText(),
  options: { silenceMs?: number; networkRetries?: number } = {},
) {
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined;
  let recognition: SpeechInputSession | null = null;
  let sampleTimer: ReturnType<typeof setInterval> | undefined;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let finishTimer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  let finalizing = false;
  let epoch = 0;
  let retries = 0;
  let recognitionStarted = false;
  let endedWithoutSpeech = false;
  let quickEnds = 0;
  let recoveringCapture = false;
  let captureRetries = 0;
  let committed = "";
  let segment = "";
  let lastWordsAt = -Infinity;
  const activity = new VoiceActivity();
  let lastResult = performance.now();
  let startedAt = lastResult;
  let loudMs = 0;
  let speaking = false;
  let resuming = false;
  let lastMeter = 0;
  let mutedSince: number | null = null;
  const silenceMs = options.silenceMs ?? SILENCE_MS;
  const gate = new SilenceGate(silenceMs);
  const words = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
  const text = () => [committed, segment].filter(Boolean).join(" ").trim().slice(0, 1000);
  const diagnostic = (event: string, detail?: string) => callbacks.onDiagnostic?.({ event, detail });
  const releaseCapture = () => {
    source?.disconnect?.();
    analyser?.disconnect?.();
    source = undefined;
    analyser = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
  };
  const cleanup = () => {
    epoch++;
    clearInterval(sampleTimer);
    clearTimeout(restartTimer);
    clearTimeout(startTimer);
    clearTimeout(finishTimer);
    recognition?.cancel();
    recognition = null;
    releaseCapture();
    callbacks.onStatus?.("idle");
    callbacks.onLevel?.(0);
    callbacks.onSpeaking(false);
    signal.removeEventListener("abort", cancel);
  };
  const cancel = () => {
    if (done) return;
    done = true;
    diagnostic("cancelled");
    cleanup();
  };
  const fail = (message: string, code?: string) => {
    if (done) return;
    done = true;
    cleanup();
    callbacks.onError(message, code);
  };
  const complete = () => {
    if (done) return;
    const answer = text();
    done = true;
    diagnostic("answer-ready");
    cleanup();
    if (answer) callbacks.onComplete(answer);
  };
  // AudioContext.resume() can remain pending indefinitely on an interrupted iPhone.
  const bounded = <T>(work: Promise<T>, ms: number, message: string) => new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(message)), ms);
    const abort = () => finish(new Error("cancelled"));
    const finish = (error?: Error, value?: T) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      error ? reject(error) : resolve(value as T);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    work.then((value) => finish(undefined, value), (error) => finish(error));
  });
  const resetRecognition = () => {
    epoch++;
    clearTimeout(startTimer);
    recognition?.cancel();
    recognition = null;
    committed = text();
    segment = "";
    loudMs = 0;
  };
  const restart = (reason: string, counted = true, delay = 500) => {
    if (done || finalizing || restartTimer || recoveringCapture) return;
    diagnostic("recognition-restart", reason);
    if (counted && ++retries > (reason === "network" ? options.networkRetries ?? 2 : 2)) {
      // Reopening recognition alone does not repair a stale capture route.
      // Try a fresh stream when sound was detected but no words arrived.
      if (reason === "sound-without-words" && captureRetries < 1) {
        retries = 0;
        void recoverCapture(reason);
        return;
      }
      fail("The microphone stopped sending words. Tap Speak to reconnect, or finish your answer by typing.", reason);
      return;
    }
    resetRecognition();
    callbacks.onStatus?.("reconnecting");
    restartTimer = setTimeout(() => {
      restartTimer = undefined;
      startRecognition();
    }, delay);
  };
  const startRecognition = () => {
    if (done || finalizing) return;
    const current = ++epoch;
    startedAt = lastResult = performance.now();
    recognitionStarted = false;
    endedWithoutSpeech = false;
    diagnostic("recognition-starting");
    const ready = () => {
      if (done || current !== epoch) return;
      recognitionStarted = true;
      clearTimeout(startTimer);
      callbacks.onStatus?.("listening");
    };
    startTimer = setTimeout(() => restart("start-timeout"), 6000);
    try {
      const session = input.speechToText({
        onStart() {
          if (done || current !== epoch) return;
          ready(); diagnostic("recognition-started");
        },
        onText(value) {
          if (done || current !== epoch) return;
          ready();
          if (words(value) !== words(segment)) {
            lastWordsAt = performance.now();
            gate.activity(lastWordsAt);
          }
          segment = value;
          lastResult = performance.now();
          loudMs = 0;
          retries = 0;
          quickEnds = 0;
          captureRetries = 0;
          diagnostic("words-received");
          callbacks.onText(text());
        },
        onError(message, code) {
          if (done || current !== epoch) return;
          diagnostic("recognition-error", code || "unknown");
          if (finalizing && text()) { complete(); return; }
          if (code === "no-speech") { endedWithoutSpeech = true; return; }
          if (code === "audio-capture") { void recoverCapture("audio-capture"); }
          else if (code === "network" || code === "aborted") restart(code, true, 1000);
          else fail(message, code);
        },
        onEnd() {
          if (done || current !== epoch) return;
          recognition = null;
          clearTimeout(startTimer);
          if (finalizing) { complete(); return; }
          // Browsers routinely end a silent recognition session. Only a
          // failure before recognition actually starts consumes retries.
          const shortEnd = performance.now() - startedAt < 1000;
          if (shortEnd && !endedWithoutSpeech) quickEnds++;
          else quickEnds = 0;
          const unexpected = !endedWithoutSpeech && (!recognitionStarted || (shortEnd && (loudMs > 0 || quickEnds > 3)));
          restart("recognition-ended", unexpected, shortEnd ? Math.min(1200, 200 * Math.max(1, quickEnds)) : 200);
        },
      });
      if (done || current !== epoch) session.cancel();
      else recognition = session;
    } catch {
      if (!done) restart("start-failed");
    }
  };
  async function acquireCapture() {
    context = sharedAudioContext();
    if (!context) throw new Error("Tap Speak to enable your microphone.");
    const capture = navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1,
    } }).then((result) => {
      // A permission prompt can resolve after cancellation or a startup timeout.
      if (done) result.getTracks().forEach((track) => track.stop());
      return result;
    });
    stream = await bounded(capture, 15000, "Microphone permission is still waiting. Allow it, then tap Speak again.");
    if (done) { cleanup(); return; }
    if (context.state !== "running") await bounded(context.resume(), 4000, "Microphone audio is paused. Tap Speak to reconnect.");
    if (done) { cleanup(); return; }
    if (context.state !== "running") throw new Error("Microphone audio is paused. Tap Speak to reconnect.");
    diagnostic("microphone-ready", context.state);
    analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source = context.createMediaStreamSource(stream);
    source.connect(analyser);
  }
  async function recoverCapture(reason: string) {
    if (done || finalizing || recoveringCapture) return;
    if (++captureRetries > 2) {
      fail("The microphone could not reconnect. Tap Speak to try again or type your answer.");
      return;
    }
    recoveringCapture = true;
    clearTimeout(restartTimer);
    restartTimer = undefined;
    resetRecognition();
    releaseCapture();
    mutedSince = null;
    activity.resetAnswer();
    callbacks.onStatus?.("reconnecting");
    diagnostic("capture-reconnecting", reason);
    try {
      await acquireCapture();
      if (done) return;
      diagnostic("capture-reconnected");
      recoveringCapture = false;
      startRecognition();
    } catch (error) {
      if (!done) fail(error instanceof Error ? error.message : "The microphone could not reconnect. Tap Speak to try again.");
    } finally {
      recoveringCapture = false;
    }
  }
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) { cancel(); return; }
  callbacks.onStatus?.("starting");
  diagnostic("microphone-starting");
  try {
    if (!handsFreeSupported()) throw new Error("Speech input is unavailable in this browser. Use typing, or open the link in Safari or Chrome.");
    await acquireCapture();
    if (done) return;
    const samples = new Float32Array(analyser!.fftSize);
    startRecognition();
    if (done) return;
    sampleTimer = setInterval(() => {
      if (done || finalizing || recoveringCapture) return;
      const now = performance.now();
      const tracks = stream?.getTracks() || [];
      if (tracks.some((track) => track.readyState === "ended")) {
        diagnostic("track-ended");
        void recoverCapture("track-ended");
        return;
      }
      if (tracks.some((track) => track.muted)) {
        mutedSince ??= now;
        if (now - mutedSince > 4000) {
          diagnostic("track-muted");
          void recoverCapture("track-muted");
        }
        return;
      }
      mutedSince = null;
      if (context?.state !== "running") {
        if (!resuming) {
          resuming = true;
          diagnostic("audio-interrupted", context?.state);
          callbacks.onStatus?.("reconnecting");
          void bounded(context!.resume(), 4000, "Microphone audio is paused. Tap Speak to reconnect.").then(() => {
            resuming = false;
            if (done) return;
            if (context?.state === "running") restart("audio-resumed");
            else fail("Microphone audio is paused. Tap Speak to reconnect.");
          }).catch((error: Error) => { if (!done) fail(error.message); });
        }
        return;
      }
      analyser!.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
      if (activity.sample(rms, now)) {
        gate.activity(now);
        loudMs += VOICE_SAMPLE_MS;
      }
      if (now - lastMeter >= 100) {
        lastMeter = now;
        callbacks.onLevel?.(Math.min(1, rms * 12));
      }
      const active = activity.speaking(now);
      if (active !== speaking) { speaking = active; callbacks.onSpeaking(active); }
      // Recognized words are stronger evidence of an unfinished sentence than
      // a continuous sound. Even if room noise persists, finish a stable answer
      // after a longer grace period without any new words.
      const wordsStalled = !!text() && now - lastWordsAt >= silenceMs + 2000;
      if (gate.ready(now, text()) || wordsStalled) {
        finalizing = true;
        clearInterval(sampleTimer);
        clearTimeout(restartTimer);
        clearTimeout(startTimer);
        diagnostic("finishing-answer", wordsStalled ? "words-stable" : "voice-pause");
        // Do not wait forever when Safari fails to emit a final onend event.
        finishTimer = setTimeout(() => { diagnostic("finish-timeout"); complete(); }, 4500);
        if (recognition) recognition.stop();
        else complete();
      } else if (!restartTimer && !resuming && (
        (loudMs >= 500 && now - lastResult >= 7000) ||
        (!text() && now - lastResult >= 20000)
      )) {
        const heardSound = loudMs >= 500;
        // Quiet periods are normal, especially with young learners. Refresh
        // a quiet recognizer without consuming its failure budget.
        restart(heardSound ? "sound-without-words" : "recognition-unresponsive", heardSound || !recognitionStarted);
      }
    }, VOICE_SAMPLE_MS);
  } catch (error) {
    if (done) { cleanup(); return; }
    diagnostic("microphone-error", error instanceof Error ? error.name : "unknown");
    fail(error instanceof DOMException && error.name === "NotAllowedError"
      ? "Microphone access was declined. Allow it in browser settings, or type your answer."
      : error instanceof Error ? error.message : "Voice input could not start. Tap Speak to try again.");
  }
}
