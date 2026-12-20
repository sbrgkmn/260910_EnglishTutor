import { handleTranscription } from "@/lib/speech/server-transcribe";
export const runtime = "nodejs";
export async function POST(request: Request) {
  return handleTranscription(request);
}
