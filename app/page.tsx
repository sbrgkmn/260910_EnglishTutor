"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  History,
  Star,
  ShieldCheck,
  MessageCircle,
  Gamepad2,
  Settings,
  Check,
  Trash2,
} from "lucide-react";
import { topics, getTopic } from "@/lib/tutor/topics";
import { TopicIcon } from "@/components/icons";
import { Modal } from "@/components/modal";
import { useTopicTool } from "@/components/use-topic-tool";
import { TutorVoice } from "@/lib/voice";
import { demoEngine } from "@/lib/tutor/demo";
import { liveEngine } from "@/lib/tutor/liveEngine";
import { talkTopics, resolveTalkTopic, getTalkTopic } from "@/lib/tutor/talkTopics";
import type { Topic } from "@/lib/tutor/topics";
import { spriteManifest } from "@/lib/teacher/spriteManifest";
import { Game } from "@/components/game/Game";
import { Conversation } from "@/components/conversation";
import { ReportView, formatTime } from "@/components/report-view";
import type { Level, SavedSession, Student, Turn } from "@/lib/types";
import {
  acknowledgeGuardian,
  clearSessions,
  getSessions,
  hasAcknowledgement,
  saveSession,
} from "@/lib/storage";
import { conversationReport } from "@/lib/tutor/report";
export default function Home() {
  const [dev, setDev] = useState(false);
  const [initialTextMode, setInitialTextMode] = useState(false);
  const [voice] = useState(() => new TutorVoice());
  const [talkVoice] = useState(() => new TutorVoice());
  const [mode, setMode] = useState<"talk" | "play">("talk");
  const [talkSelected, setTalkSelected] = useState("free");
  const [liveAvailable, setLiveAvailable] = useState(false);
  const [liveTalk, setLiveTalk] = useState(true);
  const [sessionLive, setSessionLive] = useState(false);
  const [sessionBackup, setSessionBackup] = useState(false);
  const [setupStep, setSetupStep] = useState(0);
  const [setupSettings, setSetupSettings] = useState(false);
  const setupHeading = useRef<HTMLHeadingElement>(null);
  const [speechBackup, setSpeechBackup] = useState(true);
  const [activeTalk, setActiveTalk] = useState<Topic>(talkTopics[0]);
  const [selected, setSelected] = useState("animals");
  const [student, setStudent] = useState<Student>({
    name: "",
    age: 10,
    level: "A1",
  });
  const [view, setView] = useState<
    "home" | "conversation" | "report" | "history"
  >("home");
  const [guardian, setGuardian] = useState(false);
  const [ack, setAck] = useState(false);
  const [checked, setChecked] = useState(false);
  const [sessions, setSessions] = useState<SavedSession[]>([]);
  const [current, setCurrent] = useState<SavedSession | null>(null);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const [deletePrompt, setDeletePrompt] = useState(false);
  useTopicTool((id) => {
    setMode("play"); setSelected(id);
    if (setupStep >= 2) setSetupStep(3);
  }, view === "home");
  useEffect(() => {
    if (view === "home" && setupStep > 0) setupHeading.current?.focus({ preventScroll: true });
  }, [setupStep, view]);
  useEffect(() => {
    setDev(new URLSearchParams(window.location.search).get("dev") === "true");
    setInitialTextMode(
      new URLSearchParams(window.location.search).get("mode") === "text",
    );
    try {
      setAck(hasAcknowledgement());
      setSessions(getSessions());
    } catch {
      setNotice("Browser storage is unavailable or unreadable. New practice can still run, but history may not save.");
    }
    fetch("/api/tutor", { signal: AbortSignal.timeout(5000) })
      .then((response) => response.ok ? response.json() : null)
      .then((settings) => setLiveAvailable(settings?.configured === true))
      .catch(() => {});
  }, []);
  function advanceProfile() {
    setFormError("");
    if (!/^[\p{L}\p{M}'’-]{1,24}$/u.test(student.name.trim())) {
      setFormError(
        "Use a first name or nickname, with no spaces (up to 24 letters).",
      );
      return;
    }
    setStudent({ ...student, name: student.name.trim() });
    setSetupStep(1);
  }
  function start(topicId: string) {
    if (mode === "talk") setTalkSelected(topicId);
    else setSelected(topicId);
    if (!ack) {
      setGuardian(true);
      return;
    }
    setNotice("");
    beginSession(topicId);
  }
  function accept() {
    if (!checked) return;
    setAck(true);
    try {
      acknowledgeGuardian();
    } catch {
      setNotice(
        "Acknowledgement applies to this visit. Browser storage is unavailable.",
      );
    }
    setGuardian(false);
    beginSession(mode === "talk" ? talkSelected : selected);
  }
  function beginSession(topicId: string) {
    const useLive = liveAvailable && liveTalk;
    setSessionLive(useLive);
    setSessionBackup(liveAvailable && speechBackup && (mode === "play" || useLive));
    if (mode === "talk") {
      setActiveTalk(resolveTalkTopic(topicId));
      talkVoice.unlock();
    } else voice.unlock();
    setSetupStep(3);
    setView("conversation");
  }
  function finish(turns: Turn[], duration: number) {
    const report = conversationReport(student, activeTalk, turns, duration, !sessionLive);
    let message = "";
    const session: SavedSession = {
      id: crypto.randomUUID(),
      date: new Date().toISOString(),
      student,
      topicId: activeTalk.id,
      turns,
      report,
    };
    setCurrent(session);
    try {
      saveSession(session);
      setSessions(getSessions());
    } catch {
      message += " This session could not be saved in your browser.";
    }
    setNotice(message);
    setView("report");
  }
  function removeHistory() {
    try {
      clearSessions();
      setSessions([]);
      setDeletePrompt(false);
      setNotice("Practice history has been removed from this browser.");
    } catch {
      setNotice(
        "Practice history could not be removed. Check your browser storage settings.",
      );
    }
  }
  return (
    <div
      className={`app-shell ${view === "conversation" ? "in-conversation" : ""}`}
    >
      <header className="header">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            if (view === "conversation") { voice.cancel(); talkVoice.cancel(); }
            e.preventDefault();
            setView("home");
            setNotice("");
          }}
          aria-label="Starkids home"
        >
          <img className="brand-logo" src="/starkids-logo-v1.png" alt="Starkids" width={180} height={60} />
        </a>
        {view !== "conversation" && (
          <button
            className="quiet"
            onClick={() => {
              setView(view === "history" ? "home" : "history");
              setNotice("");
            }}
          >
            <History size={18} /> My practice
            {sessions.length > 0 && (
              <span className="history-count">{sessions.length}</span>
            )}
          </button>
        )}
      </header>
      {view === "home" && (
        <main className="guided-setup">
          <div className="setup-teacher">
            <img src={spriteManifest.poses.neutral[0].src} alt="Your English practice teacher" />
          </div>
          <section className="setup-card" aria-labelledby="setup-heading">
            <div className="setup-topline">
              <button type="button" className="quiet setup-back" onClick={() => { setFormError(""); setSetupStep((step) => Math.max(0, step - 1)); }} disabled={setupStep === 0} aria-label="Previous question"><ArrowLeft size={19} /> Back</button>
              <div className="setup-progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={4} aria-valuenow={setupStep + 1}>
                {[0, 1, 2, 3].map((step) => <span key={step} className={step <= setupStep ? "filled" : ""} />)}
              </div>
              <button className="quiet setup-settings" type="button" onClick={() => setSetupSettings(true)} aria-label="Practice settings" title="Practice settings"><Settings size={20} /></button>
            </div>
            {setupStep === 0 && (
              <form className="setup-question" onSubmit={(e) => { e.preventDefault(); advanceProfile(); }}>
                <h1 id="setup-heading" ref={setupHeading} tabIndex={-1}>Hi! What's your nickname?</h1>
                <input id="nickname" aria-label="Nickname" autoComplete="off" placeholder="Your nickname" required maxLength={24} value={student.name} onChange={(e) => setStudent({ ...student, name: e.target.value })} />
                <fieldset className="setup-age">
                  <legend>How old are you?</legend>
                  <div className="age-choices">
                    {[7, 8, 9, 10, 11, 12].map((age) => (
                      <button key={age} type="button" className={`setup-choice ${student.age === age ? "chosen" : ""}`} aria-pressed={student.age === age} onClick={() => setStudent({ ...student, age })}>{age}</button>
                    ))}
                  </div>
                </fieldset>
                {formError && <p className="error" role="alert">{formError}</p>}
                <button className="primary setup-continue" type="submit">Continue <ArrowRight size={20} /></button>
              </form>
            )}
            {setupStep === 1 && (
              <div className="setup-question">
                <h1 id="setup-heading" ref={setupHeading} tabIndex={-1}>How much English do you know?</h1>
                <div className="setup-levels" role="group" aria-label="English level">
                  {([{ id: "A1", title: "A little", description: "Simple words and short sentences" }, { id: "A2", title: "Some English", description: "I can talk about everyday things" }, { id: "B1", title: "Quite a lot", description: "I can tell stories and explain ideas" }] as const).map((level) => (
                    <button key={level.id} type="button" className="setup-choice level-choice" onClick={() => { setStudent({ ...student, level: level.id }); setSetupStep(2); }}>
                      <span className={`setup-level-badge level-${level.id.toLowerCase()}`}>{level.id}</span>
                      <span className="choice-copy"><strong>{level.title}</strong><small>{level.description}</small></span>
                      <ArrowRight size={20} className="choice-arrow" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {setupStep === 2 && (
              <div className="setup-question">
                <h1 id="setup-heading" ref={setupHeading} tabIndex={-1}>What shall we do today?</h1>
                <div className="setup-modes" role="group" aria-label="Learning mode">
                  <button className="setup-choice mode-choice" onClick={() => { setMode("talk"); setSetupStep(3); }}>
                    <span className="setup-mode-icon mint"><MessageCircle size={30} /></span>
                    <span className="choice-copy"><strong>Let's Talk</strong><small>Chat with your teacher</small></span>
                    <ArrowRight size={20} className="choice-arrow" />
                  </button>
                  <button className="setup-choice mode-choice" onClick={() => { setMode("play"); setSetupStep(3); }}>
                    <span className="setup-mode-icon peach"><Gamepad2 size={30} /></span>
                    <span className="choice-copy"><strong>Play &amp; Learn</strong><small>Explore pictures and answer questions</small></span>
                    <ArrowRight size={20} className="choice-arrow" />
                  </button>
                </div>
              </div>
            )}
            {setupStep === 3 && (
              <div className="setup-question">
                <h1 id="setup-heading" ref={setupHeading} tabIndex={-1}>What would you like to {mode === "talk" ? "talk about" : "explore"}?</h1>
                <div className="setup-topics" role="group" aria-label="Choose a topic">
                  {(mode === "talk" ? talkTopics : topics).map((topic) => (
                    <button type="button" key={topic.id} className={`setup-choice topic-choice ${(mode === "talk" ? talkSelected : selected) === topic.id ? "chosen-topic" : ""}`} onClick={() => start(topic.id)}>
                      <span className={`setup-topic-icon ${topic.color}`}><TopicIcon name={topic.icon} size={23} /></span>
                      <strong>{topic.id === "free" ? "Anything!" : topic.title}</strong>
                      <ArrowRight size={16} className="choice-arrow" />
                    </button>
                  ))}
                </div>
                <p className="setup-data-note">{mode === "talk" && !(liveAvailable && liveTalk) ? "Simulated practice" : liveAvailable && (mode === "play" || liveTalk) ? `Answers go to OpenAI for ${mode === "talk" ? "conversation" : "feedback"}${speechBackup ? " and speech backup" : ""}.` : "Guided practice"}</p>
              </div>
            )}
          </section>
        </main>
      )}
      {setupSettings && (
        <Modal title="Practice settings" onClose={() => setSetupSettings(false)}>
          {liveAvailable && (
            <>
              <label className="engine-select">Conversation engine
                <select value={liveTalk ? "live" : "demo"} onChange={(e) => setLiveTalk(e.target.value === "live")}>
                  <option value="live">Live AI (OpenAI)</option>
                  <option value="demo">Simulated demo</option>
                </select>
              </label>
              <label className="check-label">
                <input type="checkbox" checked={speechBackup} onChange={(e) => setSpeechBackup(e.target.checked)} />
                <span>Use OpenAI speech backup if browser recognition fails. Short answers are sent for transcription and are never saved by Starkids.</span>
              </label>
            </>
          )}
          <label className="check-label">
            <input type="checkbox" checked={initialTextMode} onChange={(e) => setInitialTextMode(e.target.checked)} />
            <span>Start with typing</span>
          </label>
          <button className="primary full-width" onClick={() => setSetupSettings(false)}><Check size={18} /> Done</button>
        </Modal>
      )}
      {view === "conversation" && mode === "talk" && (
        <Conversation student={student} topic={activeTalk} voice={talkVoice} engine={sessionLive ? liveEngine : demoEngine} demo={!sessionLive} speechBackup={sessionBackup} dev={dev} initialTextMode={initialTextMode} onEnd={finish} />
      )}
      {view === "conversation" && mode === "play" && (
        <Game
          key={`${selected}-${student.level}`}
          topicId={selected}
          student={student}
          voice={voice}
          initialTextMode={initialTextMode}
          speechBackup={sessionBackup}
          dev={dev}
          onWorkshopChange={(topicId, level) => {
            setSelected(topicId);
            setStudent({ ...student, level });
          }}
          onExit={() => setView("home")}
        />
      )}
      {view === "report" && current && (
        <ReportView
          session={current}
          onBack={() => {
            setView("home");
            setNotice("");
          }}
          notice={notice}
        />
      )}
      {view === "history" && (
        <main className="history-main">
          <button className="quiet back-link" onClick={() => setView("home")}>
            <ArrowLeft size={16} /> Back to topics
          </button>
          <div className="history-heading">
            <div>
              <h1>My practice</h1>
              <p>Your last 20 conversations, saved in this browser.</p>
            </div>
            {sessions.length > 0 && (
              <button className="quiet" onClick={() => setDeletePrompt(true)}>
                <Trash2 size={17} /> Clear history
              </button>
            )}
          </div>
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
          {sessions.length ? (
            <div className="history-list">
              {sessions.map((s) => (
                <button
                  className="history-item"
                  key={s.id}
                  onClick={() => {
                    setCurrent(s);
                    setNotice("");
                    setView("report");
                  }}
                >
                  <span
                    className={`topic-icon ${(getTalkTopic(s.topicId) ?? getTopic(s.topicId))?.color || "mint"}`}
                  >
                    <TopicIcon name={(getTalkTopic(s.topicId) ?? getTopic(s.topicId))?.icon || "chat"} />
                  </span>
                  <span>
                    <strong>{s.report.topic}</strong>
                    <small>
                      {s.student.name} ·{" "}
                      {new Date(s.date).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}{" "}
                      ·{" "}
                      {s.report.source === "demo"
                        ? "Demo practice"
                        : "English practice"}
                    </small>
                  </span>
                  <span className="level-badge">{s.report.level}</span>
                  <span>{formatTime(s.report.duration)}</span>
                  <ArrowRight size={18} />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <Star size={35} />
              <h2>Your first conversation is waiting.</h2>
              <p>Pick a topic and give it a try. Your recap will be here.</p>
              <button className="primary" onClick={() => setView("home")}>
                Choose a topic <ArrowRight size={17} />
              </button>
            </div>
          )}
        </main>
      )}
      {guardian && (
        <Modal
          title="A quick note for a grown-up"
          onClose={() => setGuardian(false)}
        >
          <div className="guardian-icon">
            <ShieldCheck size={30} />
          </div>
          <p>
            Starkids is an experimental AI English practice tutor for ages 7–12,
            inspired by a real teacher’s lessons. It is not the teacher and can
            make mistakes.
          </p>
          <ul className="privacy-list">
            <li>
              Use a nickname. Please don’t share addresses, school names, or
              contact details.
            </li>
            <li>
              Transcripts and reports are saved only in this browser. You can
              clear them in My practice.
            </li>
            <li>
              Let’s Talk offers a local simulated conversation. When Live AI is selected, conversation text is sent to OpenAI. Configured speech and picture feedback may use the existing providers.
            </li>
            <li>
              Browser speech recognition may send audio to the browser provider. With the optional OpenAI speech backup, the app captures short answers in memory and sends them to OpenAI for transcription. Starkids does not save microphone audio.
              The tutor uses a synthetic voice. When custom voice is enabled,
              tutor text is sent to ElevenLabs to generate speech.
            </li>
          </ul>
          <label className="check-label">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>
              I am a parent or guardian and acknowledge this experimental
              practice experience.
            </span>
          </label>
          <button
            className="primary full-width"
            disabled={!checked}
            onClick={accept}
          >
            Ready to practice <ArrowRight size={17} />
          </button>
        </Modal>
      )}
      {deletePrompt && (
        <Modal
          title="Clear your practice history?"
          onClose={() => setDeletePrompt(false)}
        >
          <p>
            This removes all saved conversations and reports from this browser.
          </p>
          <div className="modal-actions">
            <button className="quiet" onClick={() => setDeletePrompt(false)}>
              Keep history
            </button>
            <button className="primary" onClick={removeHistory}>
              Clear history
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
