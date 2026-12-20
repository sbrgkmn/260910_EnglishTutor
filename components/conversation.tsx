"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Captions, Keyboard, Languages, Mic, Pause, PhoneOff, RotateCcw, SlidersHorizontal, Turtle, Volume2, VolumeX } from "lucide-react";
import type { Student, Turn, TutorState } from "@/lib/types";
import type { Topic } from "@/lib/tutor/topics";
import type { ConversationEngine } from "@/lib/tutor/conversationEngine";
import { getTalkTopic } from "@/lib/tutor/talkTopics";
import type { VoiceProvider } from "@/lib/voice/types";
import type { MouthShape } from "@/lib/voice/visemes";
import { TeacherSprite } from "./teacher/TeacherSprite";
import { teacherBackdrop } from "@/lib/teacher/backdrops";
import type { TeacherState } from "@/lib/teacher/teacherState";
import { handsFreeSupported, listenHandsFree, type MicrophoneStatus, type MicrophoneDiagnostic, type ListeningCallbacks } from "@/lib/speech/hands-free";
import { canUseSpeechBackup, listenRecordedAnswer, speechBackupSupported } from "@/lib/speech/cloud-capture";
import { activateAudioContext } from "@/lib/speech/audio-context";

export function Conversation({ voice, initialTextMode = false, student, topic, engine, demo, speechBackup = false, dev = false, onEnd }: {
  voice: VoiceProvider;
  initialTextMode?: boolean;
  student: Student;
  topic: Topic;
  engine: ConversationEngine;
  demo: boolean;
  speechBackup?: boolean;
  dev?: boolean;
  onEnd: (turns: Turn[], duration: number) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [backdrop] = useState(() => teacherBackdrop(topic.id));
  const [reaction, setReaction] = useState<TeacherState>("neutral");
  const history = useRef<Turn[]>([]);
  const [state, updateState] = useState<TutorState>("THINKING");
  const stateRef = useRef<TutorState>("THINKING");
  const [draft, setDraft] = useState("");
  const [auto, setAuto] = useState(!initialTextMode);
  const [textMode, setTextMode] = useState(initialTextMode);
  const [sound, setSound] = useState(true);
  const soundRef = useRef(true);
  const [subtitles, setSubtitles] = useState(true);
  const [slow, setSlow] = useState(false);
  const slowRef = useRef(false);
  const [help, setHelp] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [notice, setNotice] = useState("");
  const [sentence, setSentence] = useState("");
  const [micStatus, setMicStatus] = useState<MicrophoneStatus>("idle");
  const [usingBackup, setUsingBackup] = useState(false);
  const draftRef = useRef("");
  const [micEvents, setMicEvents] = useState<MicrophoneDiagnostic[]>([]);
  const [micLevel, setMicLevel] = useState(0);
  const [voiceLevel, setVoiceLevel] = useState<number | undefined>(undefined);
  const [mouthShape, setMouthShape] = useState<MouthShape | undefined>(undefined);
  const [hearing, setHearing] = useState(false);
  const [ending, setEnding] = useState(false);
  const [available, setAvailable] = useState(true);
  const live = useRef(false);
  const endingRef = useRef(false);
  const generation = useRef(0);
  const busy = useRef(true);
  const request = useRef<AbortController | null>(null);
  const input = useRef<AbortController | null>(null);
  const started = useRef(0);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = turns.at(-1)?.role === "assistant" ? turns.at(-1) : undefined;
  const submitRef = useRef<(text: string) => void>(() => {});
  function setState(next: TutorState) { stateRef.current = next; updateState(next); }
  const valid = (token: number) => live.current && !endingRef.current && generation.current === token;
  function stopInput() {
    input.current?.abort();
    input.current = null;
    setMicStatus("idle"); setMicLevel(0); setHearing(false);
    if (stateRef.current === "LISTENING") setState("READY");
  }
  async function play(text: string, token: number) {
    setSentence(text);
    setVoiceLevel(undefined);
    setMouthShape(undefined);
    if (!soundRef.current) return;
    setState("THINKING");
    let played = false;
    try {
      await voice.textToSpeech(text, {
        wholeReply: true,
        rate: slowRef.current ? 0.68 : student.level === "A1" ? 0.85 : 0.95,
        onStart: () => { if (valid(token)) setState("SPEAKING"); },
        onSentence: (value) => { if (valid(token)) setSentence(value); },
        onAudioLevel: (value) => { if (valid(token)) setVoiceLevel(value); },
        onMouthShape: (value) => { if (valid(token)) setMouthShape(value); },
        onFallback: () => { if (valid(token)) { setVoiceLevel(undefined); setMouthShape(undefined); setNotice("Using the browser voice for this reply."); } },
      });
      played = true;
    } catch {
      if (valid(token)) {
        setNotice("Audio paused. Tap Repeat, speak, or type to continue.");
        setSubtitles(true); setAuto(false);
      }
    } finally {
      if (valid(token)) setSentence(played && soundRef.current ? latestQuestion(text) : text);
    }
  }
  function latestQuestion(fallback: string) { return history.current.at(-1)?.cue?.question || fallback; }
  async function respond(text?: string) {
    if (endingRef.current || !live.current) return;
    if (text !== undefined && (busy.current || !history.current.length || !text.trim())) return;
    busy.current = true;
    stopInput();
    setHelp(false); setNotice(""); setState("THINKING");
    const token = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    const pending: Turn[] = text === undefined ? [] : [...history.current, { role: "user", content: text.trim().slice(0, 1000) }];
    try {
      const reply = await engine.reply({ student, topic, turns: pending }, controller.signal);
      if (!valid(token)) return;
      // Fast local replies get a brief visual transition. Live replies already
      // spend time waiting for the server, so play them as soon as available.
      if (demo) await new Promise((resolve) => setTimeout(resolve, 150));
      if (!valid(token)) return;
      const next: Turn[] = [...pending, { role: "assistant", content: reply.message, corrections: reply.corrections, vocabulary: reply.newVocabulary, cue: reply.cue }];
      history.current = next; setTurns(next); setDraft(""); draftRef.current = "";
      await play(reply.message, token);
    } catch (error) {
      if (valid(token)) { setNotice(error instanceof Error ? error.message : "Something went wrong. Try your answer again."); setAuto(false); setTextMode(true); }
    } finally {
      if (valid(token)) { busy.current = false; setState("READY"); }
    }
  }
  submitRef.current = (text) => { void respond(text); };
  useEffect(() => {
    live.current = true; endingRef.current = false; started.current = Date.now();
    if (!handsFreeSupported()) {
      if (speechBackup && speechBackupSupported()) setUsingBackup(true);
      else { setAvailable(false); setAuto(false); setTextMode(true); }
    }
    if (!voice.supported()) { soundRef.current = false; setSound(false); setSubtitles(true); }
    const opening = setTimeout(() => void respond(), 0);
    const hide = () => { if (document.hidden) { stopInput(); setAuto(false); setNotice("Microphone paused. Tap Speak when you're ready."); } };
    document.addEventListener("visibilitychange", hide);
    return () => {
      live.current = false; generation.current++; clearTimeout(opening); clearTimeout(finishTimer.current);
      request.current?.abort(); input.current?.abort(); voice.cancel();
      document.removeEventListener("visibilitychange", hide);
    };
    // The parent mounts a new conversation for every session.
  }, []);
  useEffect(() => {
    if (!auto || textMode || ending || state !== "READY" || !latest || help) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (controller.signal.aborted || busy.current || !live.current) return;
      input.current = controller;
      const active = () => live.current && input.current === controller && !controller.signal.aborted;
      setMicStatus("starting");
      const callbacks: ListeningCallbacks = {
        onText: (value) => { if (active()) { draftRef.current = value; setDraft(value); } },
        onSpeaking: (value) => { if (active()) setHearing(value); },
        onLevel: (value) => { if (active()) setMicLevel(value); },
        onStatus: (value) => { if (active()) { setMicStatus(value); if (usingBackup && value === "listening") setNotice(""); } },
        onDiagnostic: (event) => { if (dev && active()) setMicEvents((events) => [...events.slice(-19), event]); },
        onComplete: (value) => { if (active()) submitRef.current(value); },
        onError: (message, code) => {
          if (!active()) return;
          if (!usingBackup && speechBackup && canUseSpeechBackup(code)) {
            setUsingBackup(true);
            stopInput();
            if (draftRef.current.trim()) {
              setNotice("Your unfinished answer is ready to edit. Tap Speak for speech backup.");
              setAuto(false); setTextMode(true);
            } else {
              setNotice("Reconnecting with OpenAI speech backup…");
            }
            return;
          }
          setNotice(message); setAuto(false); setTextMode(true); stopInput();
        },
      };
      const silenceMs = student.level === "A1" ? 2300 : 2000;
      if (usingBackup) void listenRecordedAnswer(callbacks, controller.signal, silenceMs);
      else void listenHandsFree(callbacks, controller.signal, undefined, { silenceMs, networkRetries: speechBackup ? 1 : 2 });
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); if (input.current === controller) input.current = null; };
  }, [auto, textMode, ending, state, latest, help, usingBackup, speechBackup]);
  useEffect(() => {
    if (state !== "READY" || !latest) return;
    setReaction(latest.cue?.expression ?? "neutral");
    const timer = setTimeout(() => setReaction("neutral"), 1050);
    return () => clearTimeout(timer);
  }, [state, latest]);
  async function replay(slower = false) {
    if (busy.current || endingRef.current || !latest) return;
    if (slower) { slowRef.current = !slowRef.current; setSlow(slowRef.current); }
    activateAudioContext();
    soundRef.current = true; setSound(true); setHelp(false); setNotice("");
    stopInput(); busy.current = true;
    const token = ++generation.current;
    await play(latest.cue?.question || latest.content, token);
    if (valid(token)) { busy.current = false; setState("READY"); }
  }
  function microphone() {
    if (auto && !textMode) { stopInput(); setAuto(false); return; }
    if (busy.current || !available) return;
    activateAudioContext(); setHelp(false); setNotice(""); setTextMode(false); setAuto(true);
  }
  function toggleHelp() {
    if (help) { setHelp(false); return; }
    stopInput(); setHelp(true); setSubtitles(true);
  }
  function finish() {
    if (endingRef.current) return;
    endingRef.current = true; generation.current++; setEnding(true); stopInput(); setAuto(false); request.current?.abort(); voice.cancel();
    const duration = Math.floor((Date.now() - started.current) / 1000);
    finishTimer.current = setTimeout(() => onEnd(history.current, duration), 700);
  }
  const speaking = state === "SPEAKING";
  const listening = micStatus === "listening";
  const expression = ending ? "celebrating" : speaking ? "speaking" : state === "THINKING" || micStatus === "transcribing" ? "thinking" : help ? "encouraging" : listening && hearing ? "listening" : reaction;
  const status = ending ? "Lovely work!" : speaking ? "Teacher is speaking" : state === "THINKING" ? "Thinking…" : micStatus === "starting" ? "Connecting microphone…" : micStatus === "reconnecting" ? "Reconnecting microphone…" : micStatus === "transcribing" ? "Understanding your answer…" : listening ? hearing ? "I can hear you" : "Listening…" : help ? "Take your time" : textMode ? "Your turn to type" : "Your turn to speak";
  const disabled = busy.current || ending;
  const showSubtitle = subtitles || textMode || !sound || help;
  return (
    <main className="call-screen">
      <div className="call-heading">
        <div className="call-title"><h1>{getTalkTopic(latest?.cue?.topicId ?? topic.id)?.title ?? topic.title}</h1>{demo && <span className="call-demo">Simulated demo</span>}</div>
        <button className="quiet session-more" onClick={() => setShowOptions(!showOptions)} aria-expanded={showOptions} aria-controls="talk-options" aria-label="More conversation controls" title="More controls"><SlidersHorizontal size={21} /></button>
      </div>
      {showOptions && <div className="call-options" id="talk-options" aria-label="Conversation settings">
        <button className="quiet" onClick={() => { stopInput(); setAuto(false); setTextMode(true); setShowOptions(false); }} aria-pressed={textMode} disabled={ending}><Keyboard size={17} /> Type</button>
        <button className="quiet" disabled={disabled || !latest?.cue?.help} onClick={() => { toggleHelp(); setShowOptions(false); }} aria-pressed={help}><Languages size={17} /> Türkçe</button>
        <button className="quiet" disabled={disabled || !latest} onClick={() => void replay(true)} aria-pressed={slow}><Turtle size={18} /> {slow ? "Slow voice" : "Slower"}</button>
        <button className="quiet" aria-pressed={subtitles} disabled={textMode || !sound} onClick={() => setSubtitles(!subtitles)}><Captions size={18} /> Subtitles</button>
        <button className="quiet" onClick={() => { soundRef.current = !soundRef.current; setSound(soundRef.current); if (!soundRef.current) { voice.cancel(); setSubtitles(true); } }} aria-label={sound ? "Mute teacher" : "Unmute teacher"}>{sound ? <Volume2 size={19} /> : <VolumeX size={19} />}{sound ? "Mute" : "Unmute"}</button>
      </div>}
      <div className="call-stage">
        <div className="teacher-video" style={{ backgroundImage: `url(${backdrop})` }}>
          <div className="call-portrait"><TeacherSprite state={expression} talking={speaking} animated audioLevel={voiceLevel} mouthShape={mouthShape} /></div>
        </div>
        <div className={`call-wave ${speaking ? "wave-speaking" : listening ? "wave-listening" : ""}`} aria-hidden="true">
          {Array.from({ length: 17 }, (_, i) => <span key={i} style={{ height: `${listening ? 5 + micLevel * (12 + (8 - Math.abs(i - 8)) * 2.7) : 5 + (8 - Math.abs(i - 8)) * 1.45}px`, animationDelay: `${i * -85}ms` }} />)}
        </div>
        <div className="call-status" role="status">{status}</div>
        {showSubtitle && <div className="call-caption" aria-live="polite">{sentence || "Hello!"}</div>}
        {help && latest?.cue?.help && <div className="call-help" lang="tr">{latest.cue.help}<button className="quiet" onClick={() => setHelp(false)}>Continue</button></div>}
        {notice && <p className="call-notice" role="status">{notice}</p>}
        {!latest && notice && state === "READY" && <button className="primary" onClick={() => void respond()}>Try again</button>}
      </div>
      <div className="call-controls">
        <button className={`call-mic ${auto && !textMode ? "active" : ""}`} disabled={ending || !available || (!auto && disabled)} onClick={microphone} aria-label={auto && !textMode ? "Pause microphone" : "Speak"}>
          {auto && !textMode ? <Pause size={22} /> : <Mic size={23} />}<span>{auto && !textMode ? "Pause" : "Speak"}</span>
        </button>
        <button className="call-action" disabled={disabled || !latest} onClick={() => void replay()}><RotateCcw size={20} /> Repeat</button>
        <button className="call-end" disabled={ending} onClick={finish} aria-label="End conversation"><PhoneOff size={20} /> End</button>
      </div>
      {textMode && <form className="call-input" onSubmit={(e) => { e.preventDefault(); submitRef.current(draft); }}>
        <input aria-label="Your answer" placeholder="Type your answer in English…" value={draft} onChange={(e) => { draftRef.current = e.target.value; setDraft(e.target.value); }} maxLength={1000} disabled={ending} />
        <button className="primary" aria-label="Send answer" disabled={disabled || !latest || !draft.trim()}><ArrowUp size={22} /></button>
      </form>}
      {!textMode && draft && <p className="call-heard" aria-live="polite">{draft}</p>}
      {dev && <details className="game-dev mic-diagnostics"><summary>Microphone diagnostics</summary><p>{micStatus} · {usingBackup ? "OpenAI speech backup" : "Browser speech recognition"}</p><ol>{micEvents.map((event, i) => <li key={i}>{event.event}{event.detail ? `: ${event.detail}` : ""}</li>)}</ol></details>}
    </main>
  );
}
