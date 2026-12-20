import type { Student, Turn, TutorReply } from "../types";
import type { TeacherState } from "../teacher/teacherState";
import type { Topic } from "./topics";

export type ConversationCue = {
  topicId: string;
  questionId: string;
  question: string;
  help: string;
  expression: TeacherState;
  subject?: string;
};
export type ConversationReply = TutorReply & { cue: ConversationCue };
export type ConversationContext = { student: Student; topic: Topic; turns: readonly Turn[] };
export interface ConversationEngine {
  reply(context: ConversationContext, signal?: AbortSignal): Promise<ConversationReply>;
}
