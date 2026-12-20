import type { Topic } from "./topics";
import type { SessionReport, Student, Turn } from "../types";
import { talkTopics } from "./talkTopics";
import { isCorrections, isStringList } from "./validation";
export function localReport(
  student: Student,
  topic: Topic,
  turns: Turn[],
  duration: number,
  demo: boolean,
): SessionReport {
  const studentTurns = turns.filter((t) => t.role === "user");
  const text = studentTurns.map((t) => t.content.toLowerCase()).join(" ");
  return {
    topic: topic.title,
    level: student.level,
    duration,
    vocabularyPracticed: topic.targetVocabulary.filter((w) =>
      new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
        text,
      ),
    ),
    importantCorrections: turns.flatMap((t) => t.corrections || []),
    newVocabulary: [...new Set(turns.flatMap((t) => t.vocabulary || []))],
    strengths: studentTurns.length
      ? [
          `You shared ${studentTurns.length} ${studentTurns.length === 1 ? "answer" : "answers"} in English.`,
        ]
      : [],
    practiceRecommendation: studentTurns.length
      ? "Next time, try adding a reason with “because”."
      : "Try answering the opening question in a full sentence.",
    source: demo ? "demo" : "local",
  };
}
export function parseReport(
  data: unknown,
  base: Pick<SessionReport, "topic" | "level" | "duration">,
): SessionReport {
  const v = data as Record<string, unknown>;
  if (
    !v ||
    !isStringList(v.vocabularyPracticed) ||
    !isStringList(v.newVocabulary) ||
    !isStringList(v.strengths) ||
    !isCorrections(v.importantCorrections) ||
    typeof v.practiceRecommendation !== "string" ||
    v.practiceRecommendation.length > 1000
  )
    throw new Error("The session summary was incomplete.");
  return {
    ...base,
    vocabularyPracticed: v.vocabularyPracticed,
    newVocabulary: v.newVocabulary,
    strengths: v.strengths,
    importantCorrections: v.importantCorrections,
    practiceRecommendation: v.practiceRecommendation,
    source: "ai",
  };
}

// Report what was actually said; do not infer proficiency from template responses.
export function conversationReport(student: Student, topic: Topic, turns: Turn[], duration: number, demo = true): SessionReport {
  const answers = turns.filter((turn) => turn.role === "user");
  const report = localReport(student, topic, turns, duration, demo);
  const words = answers.map((turn) => turn.content.toLowerCase()).join(" ");
  const available = [...talkTopics.flatMap((t) => t.targetVocabulary), ...turns.flatMap((t) => t.vocabulary ?? []), ...turns.flatMap((t) => t.cue?.subject ? [t.cue.subject] : [])];
  const practiced = [...new Set(available)].filter((word) => word && new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(words));
  const explored = new Set([topic.id, ...turns.flatMap((t) => t.cue ? [t.cue.topicId] : [])]);
  const next = talkTopics.find((t) => !["free", "surprise"].includes(t.id) && !explored.has(t.id)) ?? talkTopics.find((t) => t.id === "imagination")!;
  const strengths = answers.length ? [`You took ${answers.length} ${answers.length === 1 ? "turn" : "turns"} in our conversation. Keep practicing!`] : ["Every conversation starts with a first try. Come back when you're ready."];
  if (answers.some((t) => /\bbecause\b/i.test(t.content))) strengths.push("You used “because” to explain a reason.");
  return { ...report, vocabularyPracticed: practiced.slice(0, 24), studentTurns: answers.length, strengths, nextTopic: next.title, practiceRecommendation: `Try ${next.title} next. Share a detail${answers.some((t) => /\bbecause\b/i.test(t.content)) ? " about your answer" : " and add a reason with 'because'"}.` };
}
