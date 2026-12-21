"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Level, TutorState, Turn } from "../types";
import type { VoiceProvider } from "../voice/types";
import { speechSentences } from "../voice";
import { handsFreeSupported, listenHandsFree, type MicrophoneStatus, type MicrophoneDiagnostic, type ListeningCallbacks } from "../speech/hands-free";
import { canUseSpeechBackup, listenRecordedAnswer, speechBackupSupported } from "../speech/cloud-capture";
import type { MouthShape } from "../voice/visemes";
import { activateAudioContext } from "../speech/audio-context";
import { generateActivity } from "../activities/generateActivity";
import { evaluateAnswer } from "../activities/evaluateAnswer";
import type {
  Activity,
  EvaluationResult,
  StudentAnswer,
} from "../activities/activityTypes";
import { applyAnswer, nextQuestion, startGame } from "./gameState";
export function useGameController({
  level,
  topicId,
  age,
  voice,
  initialTextMode,
  speechBackup = false,
  onExit,
}: {
  level: Level;
  topicId: string;
  age: number;
  voice: VoiceProvider;
  initialTextMode: boolean;
  speechBackup?: boolean;
  onExit: () => void;
}) {
  const [game, setGame] = useState(() =>
    startGame(generateActivity(level, 0, topicId)),
  );
  const gameRef = useRef(game);
  const live = useRef(true);
  const run = useRef(0);
  const busy = useRef(true);
  const soundRef = useRef(true);
  const spokenText = useRef("");
  const input = useRef<AbortController | null>(null);
  const request = useRef<AbortController | null>(null);
  const imageRequest = useRef<AbortController | null>(null);
  const [state, setState] = useState<TutorState>("THINKING");
  const [sound, setSound] = useState(true);
  const [textMode, setTextMode] = useState(initialTextMode);
  const [auto, setAuto] = useState(!initialTextMode);
  const [listening, setListening] = useState(false);
  const [micStatus, setMicStatus] = useState<MicrophoneStatus>("idle");
  const [micLevel, setMicLevel] = useState(0);
  const [usingBackup, setUsingBackup] = useState(false);
  const [voiceLevel, setVoiceLevel] = useState<number | undefined>();
  const [mouthShape, setMouthShape] = useState<MouthShape | undefined>();
  const spokenDraft = useRef("");
  const [hearing, setHearing] = useState(false);
  const [micDiagnostics, setMicDiagnostics] = useState<(MicrophoneDiagnostic & { time: string })[]>([]);
  const [draft, setDraft] = useState("");
  const [sentence, setSentence] = useState("Let’s explore!");
  const [notice, setNotice] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<string>();
  const [feedback, setFeedback] = useState<EvaluationResult | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [memoryHidden, setMemoryHidden] = useState(false);
  const [imageLoading, setImageLoading] = useState(false);
  const [feedbackSource, setFeedbackSource] = useState<"local" | "ai">("local");
  const submitRef = useRef<(a: StudentAnswer) => void>(() => {});
  const commit = (next: typeof game) => {
    gameRef.current = next;
    setGame(next);
  };
  async function speak(text: string, token: number) {
    if (!live.current || token !== run.current) return;
    spokenText.current = text;
    setVoiceLevel(undefined); setMouthShape(undefined);
    setSentence(speechSentences(text)[0] || text);
    setState("THINKING");
    setTurns((t) => [...t, { role: "assistant", content: text }]);
    if (!soundRef.current) {
      setSentence(text);
      return;
    }
    try {
      await voice.textToSpeech(text, {
        rate: level === "A1" ? 0.85 : 0.95,
        onStart: () => {
          if (live.current && token === run.current && soundRef.current)
            setState("SPEAKING");
        },
        onSentence: (s) => {
          if (live.current && token === run.current) setSentence(s);
        },
        onAudioLevel: (value) => { if (live.current && token === run.current) setVoiceLevel(value); },
        onMouthShape: (value) => { if (live.current && token === run.current) setMouthShape(value); },
        onFallback: () => {
          setVoiceLevel(undefined); setMouthShape(undefined);
          if (live.current) setNotice("Using the browser voice for now.");
        },
      });
    } catch {
      if (live.current && token === run.current) {
        setSentence(text);
        setTextMode(true);
        setAuto(false);
        setNotice("Tap Hear again for the teacher’s voice, or type your answer to keep playing.");
      }
    } finally {
      if (live.current && token === run.current && !soundRef.current)
        setSentence(text);
    }
  }
  async function ask(token: number) {
    const q = gameRef.current.activity.questions[gameRef.current.index];
    setMemoryHidden(false);
    setFeedback(null);
    setSelected(undefined);
    await speak(q.prompt, token);
    if (!live.current || token !== run.current) return;
    busy.current = false;
    setState("READY");
  }
  async function replay() {
    if (busy.current) return;
    voice.unlock?.();
    busy.current = true;
    input.current?.abort();
    setListening(false);
    const token = ++run.current;
    setNotice("");
    await speak(spokenText.current || sentence, token);
    if (live.current && token === run.current) {
      busy.current = false;
      setState("READY");
    }
  }
  async function submit(answer: StudentAnswer) {
    if (busy.current || gameRef.current.completed || !live.current) return;
    if (answer.type !== "click" && !answer.text.trim()) return;
    busy.current = true;
    input.current?.abort();
    setListening(false);
    setNotice("");
    const token = ++run.current;
    const current = gameRef.current;
    const q = current.activity.questions[current.index];
    setFeedback(null);
    setSelected(answer.type === "click" ? answer.objectId : undefined);
    setState("THINKING");
    let result = evaluateAnswer(current.activity, q, answer);
    if (answer.type !== "click") {
      const controller = new AbortController();
      request.current = controller;
      try {
        const res = await fetch("/api/activity/answer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(18000),
          ]),
          body: JSON.stringify({
            level,
            topicId,
            age,
            variant: current.activity.variant,
            questionId: q.id,
            petChoice: q.id === "pet-followup" ? q.targetId : undefined,
            choiceId: q.id === "followup" ? q.targetId : undefined,
            answer,
            guardianAcknowledged: true,
            requireAi: true,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.result) throw new Error(data.error || "The teacher could not connect. Try your answer again.");
        result = data.result;
      } catch (error) {
        if (live.current && token === run.current) {
          setDraft(answer.text); spokenDraft.current = answer.text;
          setNotice(error instanceof Error ? error.message : "The teacher could not connect. Try your answer again.");
          setAuto(false); setTextMode(true);
          busy.current = false; setState("READY");
        }
        return;
      }
    }
    if (!live.current || token !== run.current) return;
    setDraft(""); spokenDraft.current = "";
    setTurns((t) => [
      ...t,
      {
        role: "user",
        content:
          answer.type === "click" ? `Tapped ${answer.objectId}` : answer.text,
      },
    ]);
    setFeedbackSource(result.source);
    setFeedback(result);
    const updated = applyAnswer(current, q.id, answer, result);
    commit(updated);
    await speak(result.feedback, token);
    await new Promise((resolve) =>
      setTimeout(resolve, soundRef.current ? 250 : 1400),
    );
    if (!live.current || token !== run.current) return;
    if (!updated.answered.includes(q.id)) {
      busy.current = false;
      setState("READY");
      return;
    }
    const next = nextQuestion(updated);
    commit(next);
    if (next.completed) {
      setFeedback(null);
      await speak(
        `You earned ${next.earned} stars! What a lovely adventure.`,
        token,
      );
      if (live.current && token === run.current) {
        busy.current = false;
        setState("READY");
      }
    } else await ask(token);
  }
  submitRef.current = (answer) => {
    void submit(answer);
  };
  useEffect(() => {
    live.current = true;
    const token = ++run.current;
    if (!handsFreeSupported()) {
      if (speechBackup && speechBackupSupported()) setUsingBackup(true);
      else { setAuto(false); setTextMode(true); }
    }
    const opening = setTimeout(() => void ask(token), 0);
    const started = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    const hide = () => {
      if (document.hidden) {
        if (input.current && !input.current.signal.aborted)
          setNotice("Listening paused while you were away. Tap Speak when you’re ready.");
        setAuto(false);
        input.current?.abort();
        setListening(false);
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      live.current = false;
      run.current++;
      clearTimeout(opening);
      clearInterval(timer);
      input.current?.abort();
      request.current?.abort();
      imageRequest.current?.abort();
      voice.cancel();
      document.removeEventListener("visibilitychange", hide);
    };
    // A Game is keyed by student level, so a changed level starts a fresh controller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (
      state !== "READY" ||
      !auto ||
      textMode ||
      game.completed ||
      !(handsFreeSupported() || (speechBackup && speechBackupSupported()))
    )
      return;
    const controller = new AbortController();
    input.current = controller;
    const current = () => live.current && input.current === controller && !controller.signal.aborted;
    setListening(false);
    setMicStatus("starting");
    const callbacks: ListeningCallbacks = {
        onText: (text) => { if (current()) { setDraft(text); spokenDraft.current = text; } },
        onSpeaking: (value) => { if (current()) setHearing(value); },
        onStatus: (status) => {
          if (!current()) return;
          setMicStatus(status);
          setListening(status === "listening");
          if (usingBackup && status === "listening") setNotice("");
        },
        onLevel: (level) => { if (current()) setMicLevel(level); },
        onDiagnostic: (event) => {
          if (current()) setMicDiagnostics((events) => [...events.slice(-29), {
            ...event, time: new Date().toLocaleTimeString(),
          }]);
        },
        onComplete: (text) => { if (current()) submitRef.current({ type: "speech", text }); },
        onError: (message, code) => {
          if (current()) {
            if (!usingBackup && speechBackup && canUseSpeechBackup(code)) {
              setUsingBackup(true);
              controller.abort();
              if (!spokenDraft.current.trim()) { setNotice("Reconnecting with OpenAI speech backup…"); return; }
              message = "Your unfinished answer is ready to edit. Tap Speak for speech backup.";
            }
            setAuto(false);
            setTextMode(true);
            setListening(false);
            setNotice(message);
          }
        },
    };
    if (usingBackup) void listenRecordedAnswer(callbacks, controller.signal, 3000);
    else void listenHandsFree(callbacks, controller.signal, undefined, { networkRetries: speechBackup ? 1 : 2 });
    return () => {
      controller.abort();
      if (input.current === controller) input.current = null;
      setListening(false);
      setMicStatus("idle");
      setMicLevel(0);
      setHearing(false);
    };
  }, [auto, textMode, state, game.index, game.completed, usingBackup, speechBackup]);
  useEffect(() => {
    if (game.activity.questions[game.index].type !== "memory" || game.completed)
      return;
    const timer = setTimeout(() => setMemoryHidden(true), 6000);
    return () => clearTimeout(timer);
  }, [game.index, game.activity, game.completed]);
  function stop() {
    run.current++;
    input.current?.abort();
    request.current?.abort();
    imageRequest.current?.abort();
    voice.cancel();
    busy.current = false;
  }
  async function newActivity(activity: Activity, reset = false) {
    stop();
    setListening(false);
    setState("THINKING");
    busy.current = true;
    commit(startGame(activity, reset ? 0 : gameRef.current.stars));
    setFeedback(null);
    setDraft(""); spokenDraft.current = "";
    await ask(run.current);
  }
  const fetchScene = useCallback(
    async (regenerate = false) => {
      if (gameRef.current.activity.scene.composition === "illustration") return;
      setImageLoading(true);
      const current = gameRef.current;
      const controller = new AbortController();
      imageRequest.current?.abort();
      imageRequest.current = controller;
      try {
        const res = await fetch("/api/activity", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(95000),
          ]),
          body: JSON.stringify({
            level,
            topicId,
            variant: current.activity.variant,
            regenerate,
            guardianAcknowledged: true,
          }),
        });
        if (!res.ok) throw new Error();
        const activity: Activity = await res.json();
        if (
          live.current &&
          !controller.signal.aborted &&
          gameRef.current.activity.id === activity.id &&
          (regenerate || gameRef.current.answered.length === 0)
        )
          commit({
            ...gameRef.current,
            activity: { ...gameRef.current.activity, scene: activity.scene },
          });
      } catch {
        if (live.current && !controller.signal.aborted)
          setNotice("Our park picture is ready. Let’s keep playing.");
      } finally {
        if (live.current && imageRequest.current === controller)
          setImageLoading(false);
      }
    },
    [level, topicId],
  );
  return {
    game,
    feedbackSource,
    state: listening ? ("LISTENING" as const) : state,
    feedback,
    sentence,
    seconds,
    draft,
    setDraft,
    turns,
    selected,
    notice,
    textMode,
    sound,
    auto,
    micStatus,
    micLevel,
    voiceLevel,
    mouthShape,
    hearing,
    micDiagnostics,
    memoryHidden,
    imageLoading,
    fetchScene,
    submit: (a: StudentAnswer) => submitRef.current(a),
    toggleMic: () => {
      if (!handsFreeSupported() && !(speechBackup && speechBackupSupported())) {
        setTextMode(true);
        setNotice(
          "Your browser supports typing. Try Chrome to use the microphone.",
        );
        return;
      }
      activateAudioContext();
      setNotice("");
      setTextMode(false);
      setAuto((v) => !v);
    },
    toggleText: () => {
      setAuto(false);
      input.current?.abort();
      setListening(false);
      // Switching to typing is also an escape from blocked/slow audio playback.
      if (!textMode) voice.cancel();
      setTextMode((v) => !v);
    },
    toggleSound: () => {
      soundRef.current = !soundRef.current;
      setSound(soundRef.current);
      if (!soundRef.current) {
        voice.cancel();
        setSentence(spokenText.current || sentence);
      } else {
        void replay();
      }
    },
    replay,
    next: () =>
      void newActivity(
        generateActivity(level, game.activity.variant + 1, topicId),
      ),
    reset: () =>
      void newActivity(
        generateActivity(level, game.activity.variant, topicId),
        true,
      ),
    exit: () => {
      stop();
      onExit();
    },
  };
}
