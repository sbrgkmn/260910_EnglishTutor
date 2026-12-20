// Sample the browser's noise-suppressed microphone every 50 ms. A brief
// impulse is not enough to start or extend an answer. The learned room noise
// and recent voice level make the threshold relative to the speaker.
export const VOICE_SAMPLE_MS = 50;
const START_SAMPLES = 3;
const JOIN_PAUSE_MS = 150;

export class VoiceActivity {
  private noiseFloor = 0.003;
  private speechLevel = 0;
  private candidates: number[] = [];
  private lastSampleAt = -Infinity;
  firstSpeechAt: number | undefined;
  lastSpeechAt = -Infinity;

  sample(rms: number, now: number) {
    if (now <= this.lastSampleAt) return false;
    if (now - this.lastSampleAt > 100) this.candidates = [];
    this.lastSampleAt = now;
    const continuing = now - this.lastSpeechAt < JOIN_PAUSE_MS;
    const threshold = Math.max(
      0.012,
      this.noiseFloor * (continuing ? 2 : 2.6),
      this.speechLevel * (continuing ? 0.42 : 0.48),
    );
    if (rms < threshold) {
      // Learn quiet room sounds, without letting the tail of a loud syllable
      // become the new noise floor. Limit the learned floor relative to speech.
      const noise = this.speechLevel ? Math.min(rms, this.speechLevel * 0.3) : rms;
      this.noiseFloor += (noise - this.noiseFloor) * 0.08;
      this.candidates = [];
      return false;
    }
    this.candidates.push(rms);
    if (this.candidates.length > 5) this.candidates.shift();
    const peak = Math.max(...this.candidates);
    const low = Math.min(...this.candidates);
    // Quiet speech usually has a changing envelope, unlike a steady fan.
    const confirmed = continuing || (this.candidates.length >= START_SAMPLES &&
      (peak >= 0.033 || peak - low >= Math.max(0.0025, peak * 0.13)));
    if (!confirmed) {
      if (this.candidates.length === 5) this.noiseFloor += (low - this.noiseFloor) * 0.15;
      return false;
    }
    this.firstSpeechAt ??= now;
    this.lastSpeechAt = now;
    // Do not let a single loud impulse set the speaker reference.
    const typical = [...this.candidates].sort((a, b) => a - b)[Math.floor(this.candidates.length / 2)];
    this.speechLevel = Math.max(typical, this.speechLevel * 0.985);
    return true;
  }

  get hasSpeech() { return this.firstSpeechAt !== undefined; }
  speaking(now: number) { return now - this.lastSpeechAt < 250; }
  quietFor(now: number, ms: number) { return this.hasSpeech && now - this.lastSpeechAt >= ms; }
  // Keep the learned room noise across silent recording windows.
  resetAnswer() {
    this.firstSpeechAt = undefined;
    this.lastSpeechAt = -Infinity;
    this.speechLevel = 0;
    this.candidates = [];
    this.lastSampleAt = -Infinity;
  }
}
