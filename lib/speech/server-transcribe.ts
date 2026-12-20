import "server-only";

const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const formats: Record<string, string> = {
  "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg",
  "audio/wav": "wav", "audio/mpeg": "mp3",
};
const json = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function handleTranscription(request: Request, apiKey = process.env.OPENAI_API_KEY) {
  if (!apiKey) return json({ error: "Speech backup is unavailable." }, 503);
  try {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== (request.headers.get("host") || new URL(request.url).host))
      return json({ error: "Invalid request origin." }, 400);
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data") ||
        Number(request.headers.get("content-length")) > MAX_AUDIO_BYTES + 16384)
      return json({ error: "Invalid or oversized audio request." }, 400);
    // Bound the actual request even if Content-Length is absent.
    const reader = request.body?.getReader();
    if (!reader) return json({ error: "Missing audio." }, 400);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_AUDIO_BYTES + 16384) {
        await reader.cancel();
        return json({ error: "Audio is too large." }, 413);
      }
      chunks.push(new Uint8Array(value));
    }
    const form = await new Response(new Blob(chunks), { headers: { "Content-Type": request.headers.get("content-type")! } }).formData();
    const audio = form.get("audio");
    if (form.get("guardianAcknowledged") !== "true" || !(audio instanceof File) || !audio.size || audio.size > MAX_AUDIO_BYTES)
      return json({ error: "A short spoken answer and acknowledgement are required." }, 400);
    const extension = formats[audio.type.split(";")[0].toLowerCase()];
    if (!extension) return json({ error: "This audio format is unsupported." }, 400);
    const upstreamBody = new FormData();
    upstreamBody.set("file", audio, `answer.${extension}`);
    upstreamBody.set("model", "gpt-transcribe");
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstreamBody,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(25000)]),
    });
    if (!response.ok) return json({ error: "Speech backup could not transcribe your answer. Please try again." }, 502);
    const result = await response.json() as { text?: unknown };
    return json({ text: typeof result.text === "string" ? result.text.trim().slice(0, 1000) : "" });
  } catch {
    return json({ error: "Speech backup could not finish. Please try again." }, 502);
  }
}
