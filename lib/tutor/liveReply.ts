import type { ConversationReply } from "./conversationEngine";
import type { Turn } from "../types";
import { validateTutorReply } from "./validation";
import { getTalkTopic } from "./talkTopics";

export const conversationInstructions = `For the conversation cue: use a short, stable questionId for the question's intent; copy the exact final English question from message, including punctuation (or empty when the student wants to finish). Translate that question into natural Turkish in help without adding a new question. Use the closest supported topicId; change it when the student changes subject. Use subject for a short safe English vocabulary item that the student discussed, or an empty string. Select a facial expression appropriate to this reply: happy, encouraging, correction, surprised, neutral. Corrections must quote a real fragment of the latest student's answer verbatim and model its correction in the spoken message. Include only vocabulary actually introduced in that message; don't restate a correct student sentence just to teach it. Do not include identifying details in subject, corrections, or vocabulary. Keep the English question and Turkish translation separate; Turkish assistance in message is permitted only when asked. Aim for one brief acknowledgement or correction and one short question, preferably under 22 words total.`;

const normalized = (text: string) => text.normalize("NFKC").toLowerCase()
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const phrase = (text: string) => normalized(text).replace(/^["']+|[.!?"']+$/g, "").trim();

function meaningfulCorrection(original: string, corrected: string) {
  const before = phrase(original);
  const after = phrase(corrected);
  if (!before || !after || before === after) return false;
  // In a short spoken exercise, changing a student's question into a
  // statement or dropping an ability/possibility is not a grammar correction.
  if (original.trim().endsWith("?") && !corrected.trim().endsWith("?")) return false;
  const modals = (text: string) => text.match(/\b(?:can|could|would|should|may|might|must|will)\b/g)?.join(" ") ?? "";
  if (modals(before) !== modals(after)) return false;
  return true;
}

export function validateConversationReply(value: unknown, turns: readonly Turn[]): ConversationReply {
  const reply = validateTutorReply(value);
  const cue = (value as { cue?: ConversationReply["cue"] }).cue;
  if (!cue || typeof cue.topicId !== "string" || !getTalkTopic(cue.topicId) || cue.topicId === "surprise" ||
    typeof cue.questionId !== "string" || cue.questionId.length > 120 ||
    typeof cue.question !== "string" || cue.question.length > 300 ||
    typeof cue.help !== "string" || cue.help.length > 500 ||
    typeof cue.subject !== "string" || cue.subject.length > 80 ||
    !["neutral", "happy", "encouraging", "correction", "surprised"].includes(cue.expression)) {
    throw new Error("The conversation reply was incomplete.");
  }
  const latest = turns.at(-1)?.role === "user" ? turns.at(-1)!.content : "";
  // A cue is display metadata. Keep the spoken answer even if the model
  // paraphrases its question in the cue. Replay the question as actually said.
  const question = cue.question && reply.message.includes(cue.question) && cue.question.endsWith("?")
    ? cue.question : reply.message.match(/[^.!?]+\?/g)?.at(-1)?.replace(/^[\s“”‘’"']+/, "").trim() ?? "";
  const sameQuestion = normalized(question).replace(/\?$/, "") === normalized(cue.question).replace(/\?$/, "");
  return {
    ...reply,
    corrections: reply.corrections.filter((c) => meaningfulCorrection(c.original, c.corrected) && normalized(latest).includes(phrase(c.original)) && normalized(reply.message).includes(phrase(c.corrected))).slice(0, 1),
    newVocabulary: reply.newVocabulary.filter((word) => word.trim() && normalized(reply.message).includes(normalized(word)) && !turns.some((turn) => normalized(turn.content).includes(normalized(word)))).slice(0, 3),
    // Keep the required wire field present even when no subject is grounded.
    cue: { ...cue, question, help: sameQuestion ? cue.help : "", subject: cue.subject && normalized(latest).includes(normalized(cue.subject)) ? cue.subject : "" },
  };
}
