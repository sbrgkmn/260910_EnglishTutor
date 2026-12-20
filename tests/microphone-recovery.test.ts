import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { listenHandsFree } from "../lib/speech/hands-free";
import { ElevenLabsVoiceProvider } from "../lib/voice/elevenlabs";
import type { SpeechToTextService } from "../lib/speech/types";

function microphone(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const h = {
    volume: 0, contexts: 0, closes: 0, trackStops: 0, plays: 0, mediaPlays: 0,
    autoStart: true, endOnStop: true, sourceStops: 0, sourceDisconnects: 0,
    streams: [] as { readyState: string; muted: boolean; stop(): void }[],
    sessions: [] as Parameters<SpeechToTextService["speechToText"]>[0][],
    answers: [] as string[], errors: [] as string[], status: [] as string[],
    events: [] as string[], levels: [] as number[],
    context: undefined as FakeContext | undefined,
    advance(ms: number) {
      for (let remaining = ms; remaining > 0;) {
        const step = Math.min(50, remaining);
        now += step; remaining -= step;
        t.mock.timers.tick(step);
      }
    },
    current() { return h.sessions.at(-1)!; },
    async flush() { for (let i = 0; i < 16; i++) await Promise.resolve(); },
  };
  class FakeContext {
    state = "running";
    destination = {};
    constructor() { h.contexts++; h.context = this; }
    resume() { this.state = "running"; return Promise.resolve(); }
    close() { h.closes++; return Promise.resolve(); }
    decodeAudioData() { return Promise.resolve({ duration: 2 }); }
    createBufferSource() {
      const source = {
        buffer: null, onended: null as (() => void) | null,
        connect() {}, disconnect() { h.sourceDisconnects++; },
        start() { h.plays++; queueMicrotask(() => source.onended?.()); },
        stop() { h.sourceStops++; },
      };
      return source;
    }
    createAnalyser() {
      return { fftSize: 2048, disconnect() {}, getFloatTimeDomainData(data: Float32Array) { data.fill(h.volume); } };
    }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  }
  const capture = async () => {
    const track = { readyState: "live", muted: false, stop() { this.readyState = "ended"; h.trackStops++; } };
    h.streams.push(track);
    return { getTracks: () => [track] } as unknown as MediaStream;
  };
  for (const [key, value] of Object.entries({
    window: { AudioContext: FakeContext, SpeechRecognition: class {} },
    navigator: { mediaDevices: { getUserMedia: capture } },
    Audio: class { play() { h.mediaPlays++; return Promise.resolve(); } },
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (before) Object.defineProperty(globalThis, key, before); else Reflect.deleteProperty(globalThis, key); });
  }
  const input: SpeechToTextService = {
    supported: () => true,
    speechToText(cb) {
      h.sessions.push(cb);
      if (h.autoStart) cb.onStart?.();
      return { cancel() {}, stop() { if (h.endOnStop) cb.onEnd(); } };
    },
  };
  const options = {
    onText() {}, onSpeaking() {},
    onComplete: (answer: string) => h.answers.push(answer),
    onError: (error: string) => h.errors.push(error),
    onStatus: (status: string) => h.status.push(status),
    onLevel: (level: number) => h.levels.push(level),
    onDiagnostic: ({ event, detail }: { event: string; detail?: string }) => h.events.push([event, detail].filter(Boolean).join(":")),
  };
  function listen(controller = new AbortController()) {
    t.after(() => controller.abort());
    return listenHandsFree(options, controller.signal, input);
  }
  return Object.assign(h, { listen, capture });
}

test("twelve spoken answers alternate with teacher playback using one unlocked context and release every microphone", async (t) => {
  const h = microphone(t);
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array([73, 68, 51]), { headers: { "Content-Type": "audio/mpeg" } }));
  const voice = new ElevenLabsVoiceProvider();
  voice.unlock();
  let starts = 0;
  for (let i = 0; i < 12; i++) {
    await voice.textToSpeech(`Question ${i + 1}`, { onStart: () => starts++ });
    await h.listen();
    assert.equal(h.status.at(-1), "listening");
    h.volume = 0.06; h.advance(700);
    h.current().onText(`Answer ${i + 1}`);
    h.volume = 0; h.advance(3000);
    assert.equal(h.answers.length, i + 1);
    assert.equal(h.answers[i], `Answer ${i + 1}`);
    assert.equal(h.streams[i].readyState, "ended");
  }
  assert.equal(starts, 12);
  assert.equal(h.plays, 12);
  assert.equal(h.contexts, 1);
  assert.equal(h.closes, 0);
  assert.equal(h.mediaPlays, 0, "avoid the HTML media/Safari recognition interaction");
  assert.equal(h.trackStops, 12);
  assert.ok(h.levels.some((level) => level > 0.5));
  assert.deepEqual(h.errors, []);
});

test("sound without transcripts restarts recognition and ignores late events from the old session", async (t) => {
  const h = microphone(t);
  await h.listen();
  const stale = h.current();
  h.volume = 0.06; h.advance(7000);
  assert.ok(h.events.includes("recognition-restart:sound-without-words"));
  assert.equal(h.status.at(-1), "reconnecting");
  h.advance(500);
  assert.equal(h.sessions.length, 2);
  stale.onText("old words"); stale.onError("old failure", "not-allowed"); stale.onEnd();
  h.current().onText("I see a bus."); h.volume = 0; h.advance(3000);
  assert.deepEqual(h.answers, ["I see a bus."]);
  assert.deepEqual(h.errors, []);
});

test("stalled recognition has startup and quiet-session deadlines instead of endless Listening", async (t) => {
  const h = microphone(t);
  h.autoStart = false;
  await h.listen();
  assert.equal(h.status.at(-1), "starting");
  h.advance(6000);
  assert.ok(h.events.includes("recognition-restart:start-timeout"));
  h.autoStart = true; h.advance(500);
  assert.equal(h.status.at(-1), "listening");
  h.advance(20000);
  assert.ok(h.events.includes("recognition-restart:recognition-unresponsive"));
});

test("network failures retry twice and then keep the answer editable with an actionable error", async (t) => {
  const h = microphone(t);
  await h.listen();
  for (let i = 0; i < 3; i++) {
    h.current().onError("Network failed", "network");
    h.advance(1000);
  }
  assert.equal(h.sessions.length, 3);
  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /Tap Speak/);
  assert.equal(h.status.at(-1), "idle");
  assert.equal(h.trackStops, 1);
});

test("missing final onend still submits captured words exactly once", async (t) => {
  const h = microphone(t); h.endOnStop = false;
  await h.listen();
  h.current().onText("The bus is yellow.");
  h.advance(3000);
  assert.equal(h.answers.length, 0);
  h.advance(4500);
  h.current().onEnd();
  h.advance(10000);
  assert.deepEqual(h.answers, ["The bus is yellow."]);
  assert.equal(h.trackStops, 1);
});

test("interrupted phone audio cannot leave a pending resume stuck indefinitely", async (t) => {
  const h = microphone(t);
  await h.listen();
  h.context!.state = "interrupted";
  h.context!.resume = () => new Promise(() => {});
  h.advance(50);
  assert.equal(h.status.at(-1), "reconnecting");
  h.advance(4000); await h.flush();
  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /Tap Speak/);
  assert.equal(h.trackStops, 1);
});

test("muted and disconnected tracks reacquire capture, keeping the same unfinished answer", async (t) => {
  const h = microphone(t);
  await h.listen();
  const old = h.current();
  old.onText("I like dogs");
  h.streams[0].muted = true;
  h.advance(4100); await h.flush();
  assert.ok(h.events.includes("capture-reconnecting:track-muted"));
  assert.equal(h.streams.length, 2);
  assert.equal(h.streams[0].readyState, "ended");
  assert.equal(h.status.at(-1), "listening");
  old.onText("stale words");
  h.streams[1].readyState = "ended";
  h.advance(50); await h.flush();
  assert.ok(h.events.includes("capture-reconnecting:track-ended"));
  assert.equal(h.streams.length, 3);
  h.current().onText("and cats."); h.advance(3100);
  assert.deepEqual(h.answers, ["I like dogs and cats."]);
  assert.equal(h.trackStops, 3);
  assert.deepEqual(h.errors, []);
});

test("long quiet periods and ordinary no-speech endings do not exhaust retry budget", async (t) => {
  const h = microphone(t);
  await h.listen();
  for (let i = 0; i < 5; i++) {
    h.advance(20500);
    assert.equal(h.status.at(-1), "listening");
  }
  for (let i = 0; i < 6; i++) {
    h.current().onError("No words", "no-speech");
    h.current().onEnd();
    h.advance(200);
    assert.equal(h.status.at(-1), "listening");
  }
  h.current().onText("I was thinking."); h.advance(3100);
  assert.deepEqual(h.answers, ["I was thinking."]);
  assert.deepEqual(h.errors, []);
});

test("a browser audio-capture error opens a new track and safely ignores the previous session", async (t) => {
  const h = microphone(t); await h.listen();
  const old = h.current();
  old.onError("capture failed", "audio-capture"); old.onEnd();
  await h.flush();
  assert.equal(h.streams.length, 2);
  assert.equal(h.sessions.length, 2);
  assert.equal(h.status.at(-1), "listening");
  old.onText("ignore this");
  h.current().onText("My answer."); h.advance(3100);
  assert.deepEqual(h.answers, ["My answer."]);
  assert.deepEqual(h.errors, []);
});

test("permission resolved after cancellation releases the late microphone without starting recognition", async (t) => {
  const h = microphone(t);
  let grant!: (stream: MediaStream) => void;
  t.mock.method(navigator.mediaDevices, "getUserMedia", () => new Promise<MediaStream>((resolve) => { grant = resolve; }));
  const controller = new AbortController();
  const pending = h.listen(controller);
  controller.abort();
  await pending;
  grant(await h.capture()); await h.flush();
  assert.equal(h.streams[0].readyState, "ended");
  assert.equal(h.sessions.length, 0);
  assert.deepEqual(h.answers, []);
  assert.deepEqual(h.errors, []);
});

test("a suspended context during microphone startup returns a retry action within four seconds", async (t) => {
  const h = microphone(t);
  new ElevenLabsVoiceProvider().unlock();
  h.context!.state = "suspended";
  h.context!.resume = () => new Promise(() => {});
  const pending = h.listen();
  await h.flush(); h.advance(4000); await pending;
  assert.equal(h.sessions.length, 0);
  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /Tap Speak/);
  assert.equal(h.trackStops, 1);
});

test("cancelled Web Audio playback disconnects the source and a later question still plays", async (t) => {
  const h = microphone(t);
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array([73, 68, 51]), { headers: { "Content-Type": "audio/mpeg" } }));
  const voice = new ElevenLabsVoiceProvider();
  voice.unlock();
  const createSource = h.context!.createBufferSource.bind(h.context);
  h.context!.createBufferSource = () => ({ ...createSource(), start() { h.plays++; } });
  const pending = voice.textToSpeech("Can you find the bus?");
  await h.flush();
  assert.equal(h.plays, 1);
  voice.cancel(); await pending;
  assert.equal(h.sourceStops, 1);
  assert.equal(h.sourceDisconnects, 1);
  h.context!.createBufferSource = createSource;
  await voice.textToSpeech("What color is the bus?");
  assert.equal(h.plays, 2);
  assert.equal(h.mediaPlays, 0);
});

test("Let's Talk processes simulated speech turns after browser synthesis and keeps context", async (t) => {
  const { TutorVoice } = await import("../lib/voice");
  const { demoEngine } = await import("../lib/tutor/demo");
  const { getTalkTopic } = await import("../lib/tutor/talkTopics");
  const h = microphone(t);
  const rates: number[] = [];
  class Utterance {
    lang = ""; rate = 1; voice = null;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror = null;
    constructor(public text: string) {}
  }
  Object.assign(window, {
    speechSynthesis: {
      getVoices: () => [],
      speak: (utterance: Utterance) => { rates.push(utterance.rate); queueMicrotask(() => { utterance.onstart?.(); utterance.onend?.(); }); },
      cancel() {},
    },
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "SpeechSynthesisUtterance");
  Object.defineProperty(globalThis, "SpeechSynthesisUtterance", { configurable: true, value: Utterance });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "SpeechSynthesisUtterance", previous); else Reflect.deleteProperty(globalThis, "SpeechSynthesisUtterance"); });
  t.mock.method(globalThis, "fetch", async () => Response.json({ provider: "browser" }));
  const voice = new TutorVoice();
  voice.unlock();
  const turns: import("../lib/types").Turn[] = [];
  const student = { name: "Tester", level: "A1" as const, age: 10 };
  const topic = getTalkTopic("animals")!;
  const answers = ["I like dolphins.", "Because they are clever.", "No.", "Let's talk about food instead.", "I like pizza.", "Cheese."];
  for (let i = 0; i < answers.length; i++) {
    const reply = await demoEngine.reply({ student, topic, turns });
    turns.push({ role: "assistant", content: reply.message, cue: reply.cue });
    await voice.textToSpeech(reply.message, { rate: i === 2 ? 0.68 : 0.85 });
    await h.listen();
    h.volume = 0.07; h.advance(500);
    h.current().onText(answers[i]);
    h.volume = 0; h.advance(3100);
    assert.equal(h.answers.at(-1), answers[i]);
    turns.push({ role: "user", content: h.answers.at(-1)! });
  }
  const reply = await demoEngine.reply({ student, topic, turns });
  assert.equal(reply.cue.topicId, "food");
  assert.equal(reply.cue.subject, "pizza");
  assert.ok(rates.includes(0.68));
  assert.equal(h.trackStops, answers.length);
  assert.deepEqual(h.errors, []);
});

test("live dialogue and configured teacher voice accept six simulated microphone answers without duplicate submits", async (t) => {
  const { TutorVoice } = await import("../lib/voice");
  const { liveEngine } = await import("../lib/tutor/liveEngine");
  const { getTalkTopic } = await import("../lib/tutor/talkTopics");
  const h = microphone(t);
  const question = "What would you like to talk about?";
  let replies = 0;
  let audioRequests = 0;
  const answers = ["I like dolphins.", "They can swim.", "Yesterday I see one.", "Let's talk about food.", "I love pizza with mushrooms.", "We cook together."];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/tts" && init?.method !== "POST") return Response.json({ provider: "elevenlabs" });
    if (url === "/api/tts") {
      audioRequests++;
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.text, `Thank you for telling me. ${question}`);
      return new Response(new Uint8Array([73, 68, 51]), { headers: { "Content-Type": "audio/mpeg" } });
    }
    assert.equal(url, "/api/tutor");
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.demo, false);
    assert.equal(payload.turns.filter((turn: { role: string }) => turn.role === "user").length, replies);
    replies++;
    return Response.json({ message: `Thank you for telling me. ${question}`, corrections: [], newVocabulary: [], cue: { topicId: "free", questionId: "next", question, help: "Ne hakkında konuşmak istersin?", expression: "happy", subject: "" } });
  });
  const voice = new TutorVoice();
  voice.unlock();
  const turns: import("../lib/types").Turn[] = [];
  for (const answer of answers) {
    const reply = await liveEngine.reply({ student: { name: "Tester", level: "A1", age: 10 }, topic: getTalkTopic("free")!, turns });
    turns.push({ role: "assistant", content: reply.message, cue: reply.cue });
    await voice.textToSpeech(reply.message, { wholeReply: true });
    await h.listen();
    assert.equal(h.status.at(-1), "listening");
    h.volume = 0.07; h.advance(500);
    h.current().onText(answer);
    h.volume = 0; h.advance(3100);
    assert.equal(h.answers.at(-1), answer);
    assert.equal(h.answers.length, replies);
    assert.equal(h.trackStops, replies);
    turns.push({ role: "user", content: answer });
  }
  assert.equal(replies, 6);
  assert.equal(audioRequests, 6);
  assert.equal(h.plays, 6);
  assert.deepEqual(h.errors, []);
});

function fakeRecorder(t: TestContext) {
  class Recorder {
    static isTypeSupported() { return true; }
    state = "inactive";
    mimeType = "audio/webm;codecs=opus";
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob(["simulated audio"], { type: "audio/webm" }) });
        this.onstop?.();
      });
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder");
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: Recorder });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "MediaRecorder", previous); else Reflect.deleteProperty(globalThis, "MediaRecorder"); });
}

test("speech backup discards silent windows, submits each spoken answer once and releases capture before upload", async (t) => {
  const { listenRecordedAnswer } = await import("../lib/speech/cloud-capture");
  const h = microphone(t); fakeRecorder(t);
  let uploads = 0;
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: FormData }) => {
    assert.ok(h.streams.every((track) => track.readyState === "ended"));
    assert.equal(init.body.get("guardianAcknowledged"), "true");
    assert.ok(init.body.get("audio") instanceof Blob);
    return Response.json({ text: `Spoken answer ${++uploads}` });
  });
  for (let i = 0; i < 6; i++) {
    const controller = new AbortController(); t.after(() => controller.abort());
    await listenRecordedAnswer({ onText() {}, onSpeaking() {}, onStatus: (value) => h.status.push(value), onComplete: (value) => h.answers.push(value), onError: (value) => h.errors.push(value) }, controller.signal, 2300);
    assert.equal(h.status.at(-1), "listening");
    h.advance(15000); await h.flush();
    assert.equal(uploads, i, "silence should never trigger a network request");
    h.volume = 0.06; h.advance(650); h.volume = 0; h.advance(2350); await h.flush();
    assert.equal(h.answers.at(-1), `Spoken answer ${i + 1}`);
    assert.equal(h.trackStops, i + 1);
  }
  assert.equal(uploads, 6);
  assert.deepEqual(h.errors, []);
});

test("speech backup reacquires an ended track and cancellation discards the current clip", async (t) => {
  const { listenRecordedAnswer } = await import("../lib/speech/cloud-capture");
  const h = microphone(t); fakeRecorder(t);
  let uploads = 0;
  t.mock.method(globalThis, "fetch", async () => { uploads++; return Response.json({ text: "unexpected" }); });
  const controller = new AbortController();
  await listenRecordedAnswer({ onText() {}, onSpeaking() {}, onComplete: (value) => h.answers.push(value), onError: (value) => h.errors.push(value), onStatus: (value) => h.status.push(value) }, controller.signal, 2300);
  h.streams[0].readyState = "ended";
  h.advance(50); await h.flush();
  assert.equal(h.streams.length, 2);
  assert.equal(h.status.at(-1), "listening");
  h.volume = 0.08; h.advance(800);
  controller.abort(); h.volume = 0; h.advance(4000); await h.flush();
  assert.equal(uploads, 0);
  assert.equal(h.trackStops, 2);
  assert.deepEqual(h.answers, []);
  assert.deepEqual(h.errors, []);
});

test("persistent soft room noise and isolated loud clicks do not prolong a completed native answer", async (t) => {
  const h = microphone(t);
  await h.listen();
  h.volume = 0.017; h.advance(2400); // fan at a stable level
  assert.deepEqual(h.answers, []);
  h.volume = 0.075; h.advance(900); h.current().onText("I like bananas.");
  h.volume = 0.019; h.advance(800);
  h.volume = 0.17; h.advance(50); // a brief click
  h.volume = 0.019; h.advance(2200);
  assert.deepEqual(h.answers, ["I like bananas."]);
  assert.deepEqual(h.errors, []);
  assert.equal(h.trackStops, 1);
});

test("stable recognized words end a turn even when louder background sound continues", async (t) => {
  const h = microphone(t);
  await h.listen();
  h.volume = 0.06; h.advance(900); h.current().onText("I like apples");
  h.volume = 0.055; h.advance(2000); h.current().onText("I like apples.");
  h.advance(3050);
  assert.deepEqual(h.answers, ["I like apples."]);
  assert.ok(h.events.includes("finishing-answer:words-stable"));
});

test("backup ignores continuous fan sound and isolated clicks, then sends once after a second spoken phrase", async (t) => {
  const { listenRecordedAnswer } = await import("../lib/speech/cloud-capture");
  const h = microphone(t); fakeRecorder(t);
  let uploads = 0;
  t.mock.method(globalThis, "fetch", async () => { uploads++; return Response.json({ text: "I like dogs and cats." }); });
  const controller = new AbortController(); t.after(() => controller.abort());
  await listenRecordedAnswer({ onText() {}, onSpeaking() {}, onComplete: (value) => h.answers.push(value), onError: (value) => h.errors.push(value) }, controller.signal, 2300);
  h.volume = 0.018; h.advance(6000);
  for (let i = 0; i < 6; i++) { h.volume = 0.09; h.advance(50); h.volume = 0.018; h.advance(1100); }
  await h.flush(); assert.equal(uploads, 0);
  h.volume = 0.08; h.advance(600);
  h.volume = 0.018; h.advance(1000);
  h.volume = 0.065; h.advance(450);
  h.volume = 0.019; h.advance(1000);
  h.volume = 0.12; h.advance(50);
  h.volume = 0.019; h.advance(1300); await h.flush();
  assert.equal(uploads, 1);
  assert.deepEqual(h.answers, ["I like dogs and cats."]);
  assert.equal(h.trackStops, 1);
  assert.deepEqual(h.errors, []);
});
