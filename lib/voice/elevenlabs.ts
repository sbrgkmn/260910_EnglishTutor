import type { VoiceOptions, VoiceProvider } from "./types";
import { activateAudioContext, sharedAudioContext } from "../speech/audio-context";
import { buildMouthTimeline, mouthAt, readAlignment, type MouthCue, type MouthShape } from "./visemes";
// Only this same-origin endpoint is visible to the browser. Credentials and voice ID stay on the server.
export class ElevenLabsVoiceProvider implements VoiceProvider {
  private audio: HTMLAudioElement | null = null;
  private active: {
    controller: AbortController;
    settle: (error?: Error) => void;
  } | null = null;
  supported() {
    return typeof window !== "undefined" && (!!window.AudioContext || typeof Audio !== "undefined");
  }
  unlock() {
    if (!this.supported() || this.active) return;
    // HTML media playback can stall iOS SpeechRecognition after a few turns.
    // Prefer Web Audio, using the same context as the microphone analyser.
    if (sharedAudioContext()) {
      activateAudioContext();
      return;
    }
    this.audio ??= new Audio();
    // A tiny silent WAV primes this reusable media element inside the Start click.
    this.audio.src =
      "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEARKwAAESsAAABAAgAZGF0YQEAAACA";
    void this.audio
      .play()
      .then(() => {
        if (!this.active) this.audio?.pause();
      })
      .catch(() => {});
  }
  textToSpeech(text: string, options: VoiceOptions = {}): Promise<void> {
    this.cancel();
    if (!this.supported())
      return Promise.reject(new Error("Audio is unavailable in this browser."));
    const context = sharedAudioContext();
    const audio = context ? null : (this.audio ??= new Audio());
    const controller = new AbortController();
    return new Promise((resolve, reject) => {
      let done = false;
      let objectUrl: string | undefined;
      let source: AudioBufferSourceNode | undefined;
      let analyser: AnalyserNode | undefined;
      let meter: ReturnType<typeof setInterval> | undefined;
      let playing = false;
      let timeline: MouthCue[] = [];
      let lastMouth: MouthShape | undefined;
      let quietSince: number | undefined;
      let timer = setTimeout(
        () => settle(new Error("Voice could not start. Tap Hear again to retry.")),
        12000,
      );
      const settle = (error?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(meter);
        analyser?.disconnect();
        options.onAudioLevel?.(0);
        options.onMouthShape?.(undefined);
        controller.abort();
        if (source) {
          source.onended = null;
          try { source.stop(); } catch { /* Already ended. */ }
          source.disconnect();
        }
        if (audio) {
          audio.onplaying = null;
          audio.onended = null;
          audio.onerror = null;
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
        }
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        if (this.active?.controller === controller) this.active = null;
        error ? reject(error) : resolve();
      };
      this.active = { controller, settle };
      void (async () => {
        try {
          const requestSpeech = (timing: boolean) => fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({ text, guardianAcknowledged: true, ...(options.rate === undefined ? {} : { rate: options.rate }), ...(timing ? { timing: true } : {}) }),
          });
          let response = await requestSpeech(!!options.onMouthShape);
          if (done) return;
          // Keep the custom voice available if timestamp generation fails.
          if (!response.ok && options.onMouthShape) response = await requestSpeech(false);
          if (done) return;
          if (!response.ok) throw new Error("Custom voice is unavailable.");
          let blob: Blob;
          if (response.headers.get("content-type")?.includes("application/json")) {
            const result = await response.json() as { audio?: string; alignment?: unknown };
            if (!result.audio) throw new Error("Custom voice returned no audio.");
            const bytes = Uint8Array.from(atob(result.audio), (c) => c.charCodeAt(0));
            blob = new Blob([bytes], { type: "audio/mpeg" });
            const alignment = readAlignment(result.alignment);
            if (alignment) timeline = buildMouthTimeline(alignment);
          } else if (response.headers.get("content-type")?.startsWith("audio/")) {
            blob = await response.blob();
          } else throw new Error("Custom voice is unavailable.");
          if (done) return;
          if (!blob.size) throw new Error("Custom voice returned no audio.");
          if (context) {
            const buffer = await context.decodeAudioData(await blob.arrayBuffer());
            if (done) return;
            await context.resume();
            if (done) return;
            if (context.state !== "running") throw new Error("Tap Hear again to enable sound.");
            source = context.createBufferSource();
            source.buffer = buffer;
            let started = context.currentTime;
            if (options.onAudioLevel || (timeline.length && options.onMouthShape)) {
              analyser = context.createAnalyser();
              analyser.fftSize = 512;
              const samples = new Float32Array(analyser.fftSize);
              source.connect(analyser);
              analyser.connect(context.destination);
              meter = setInterval(() => {
                analyser!.getFloatTimeDomainData(samples);
                const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
                const level = Math.min(1, rms * 6);
                options.onAudioLevel?.(level);
                if (timeline.length && options.onMouthShape) {
                  // Drive poses from the same clock as audio playback, rather
                  // than accumulating timer delays. Keep M/B/P closure even
                  // at low energy; only suppress other poses at true pauses.
                  const shape = mouthAt(timeline, Math.max(0, context.currentTime - started + 0.025));
                  const now = context.currentTime;
                  if (level < 0.015) quietSince ??= now;
                  else quietSince = undefined;
                  const sustainedQuiet = quietSince !== undefined && now - quietSince > 0.12;
                  const mouth = sustainedQuiet && shape !== "closed" ? "rest" : shape;
                  if (mouth !== lastMouth) { lastMouth = mouth; options.onMouthShape(mouth); }
                }
              }, timeline.length ? 30 : 100);
            } else source.connect(context.destination);
            source.onended = () => settle();
            clearTimeout(timer);
            timer = setTimeout(() => settle(new Error("Voice playback paused.")), Math.max(15000, (buffer.duration + 5) * 1000));
            started = context.currentTime;
            if (timeline.length) options.onMouthShape?.(mouthAt(timeline, 0));
            source.start();
            options.onStart?.();
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          // The Start click may still be finishing its silent unlock clip.
          // Only listen to playback events once the actual lesson audio is ready.
          audio!.src = objectUrl;
          audio!.onplaying = () => {
            if (playing || done) return;
            playing = true;
            clearTimeout(timer);
            timer = setTimeout(() => settle(new Error("Voice playback paused.")), Math.max(15000, Math.min(60000, text.length * 150)));
            options.onStart?.();
            if (timeline.length && options.onMouthShape) {
              meter = setInterval(() => {
                const mouth = mouthAt(timeline, audio!.currentTime + 0.025);
                if (mouth !== lastMouth) { lastMouth = mouth; options.onMouthShape?.(mouth); }
              }, 40);
            }
          };
          audio!.onended = () => { if (playing) settle(); };
          audio!.onerror = () => settle(new Error("Custom audio could not play."));
          await audio!.play();
        } catch (error) {
          if (!done)
            settle(
              error instanceof Error
                ? error
                : new Error("Custom voice could not play."),
            );
        }
      })();
    });
  }
  cancel() {
    this.active?.settle();
  }
}
