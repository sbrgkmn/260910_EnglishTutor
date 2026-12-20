import { buildTutorPrompt } from "@/lib/tutor/buildTutorPrompt";
import { validateRequest, validateTutorReply } from "@/lib/tutor/validation";
import { structuredResponse, type TutorConfig } from "@/lib/tutor/llm";
import { replySchema, conversationReplySchema } from "@/lib/tutor/schemas";
import { demoReply, simulateConversation } from "@/lib/tutor/demo";
import { conversationInstructions, validateConversationReply } from "./liveReply";
import { readRequest, errorResponse } from "@/lib/tutor/http";
export async function handleTutor(request: Request, config?: TutorConfig) {
  try {
    const body = await readRequest(request);
    const { student, topic, turns, demo } = validateRequest(body);
    const conversation = body?.conversation === true;
    const prompt = buildTutorPrompt(student, topic, turns);
    const reply = demo
      ? conversation ? simulateConversation({ student, topic, turns }) : demoReply(topic, turns, student.level)
      : await structuredResponse(
          conversation ? `${prompt.instructions}\n\n${conversationInstructions}` : prompt.instructions,
          prompt.input,
          conversation ? conversationReplySchema : replySchema,
          conversation ? "conversation_reply" : "tutor_reply",
          request.signal,
          config,
        ).then((value) => conversation ? validateConversationReply(value, turns) : validateTutorReply(value));
    return Response.json(
      { ...reply, mode: demo ? "demo" : "ai" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
