import type { ConversationEngine } from "./conversationEngine";
import { validateConversationReply } from "./liveReply";

export const liveEngine: ConversationEngine = {
  async reply({ student, topic, turns }, signal) {
    // A bounded suffix starts with the teacher, preserving alternating roles.
    const recent = turns.slice(-120);
    const bounded = recent[0]?.role === "user" ? recent.slice(1) : recent;
    const response = await fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ student, topicId: topic.id, turns: bounded.map(({ role, content }) => ({ role, content })), demo: false, conversation: true, guardianAcknowledged: true }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(50000)]) : AbortSignal.timeout(50000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The teacher could not connect. Please try again.");
    return validateConversationReply(data, turns);
  },
};
