import type { MouthShape } from "./visemes";
export type VoiceProviderName = "browser" | "elevenlabs";
export type VoiceOptions = {
  rate?: number;
  wholeReply?: boolean;
  onAudioLevel?: (level: number) => void;
  onMouthShape?: (shape: MouthShape | undefined) => void;
  onStart?: () => void;
  onSentence?: (sentence: string) => void;
  onFallback?: () => void;
};
export interface VoiceProvider {
  supported(): boolean;
  textToSpeech(text: string, options?: VoiceOptions): Promise<void>;
  cancel(): void;
  unlock?(): void;
}
export type VoiceConfig = {
  provider?: string;
  apiKey?: string;
  voiceId?: string;
};
