import type { Correction, Level, Turn, TutorReply } from "../types";
import type { Topic } from "./topics";
import type { ConversationContext, ConversationEngine, ConversationReply, ConversationCue } from "./conversationEngine";
import { general, levelPrompt, openings, questions, subjectPrompts, type Prompt } from "./dialogue";
import { getTalkTopic } from "./talkTopics";

const normal = (text: string) => text.toLowerCase().replace(/[’]/g, "'").trim();
const canonical = (text: string) => normal(text).replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const lastQuestion = (text: string) => text.match(/[^.!?]+\?/g)?.at(-1)?.trim() ?? "";
const relevantWords: Record<string, RegExp> = {
  animals: /\b(dolphins?|dogs?|cats?|rabbits?|horses?|birds?|lions?|tigers?|elephants?|pets?|animals?|fish|hamsters?)\b/i,
  food: /\b(pizza|pasta|apples?|bananas?|bread|food|rice|chocolate|sandwich(?:es)?|fruit|ice cream|vegetables|breakfast|lunch|dinner)\b/i,
  hobbies: /\b(football|soccer|basketball|tennis|swimming|drawing|painting|dancing|music|guitar|piano|reading|cycling|games?|hobb(?:y|ies))\b/i,
  school: /\b(school|science|maths?|english|art|history|homework|class|teacher|subjects?)\b/i,
  family: /\b(family|mother|father|mom|dad|sister|brother|grandma|grandpa|parents?)\b/i,
  holiday: /\b(travel|trips?|holiday|vacation|beach|mountains?|camping|plane|train|countries|paris|london)\b/i,
  imagination: /\b(dragons?|magic|superpower|fly|invisible|spaceship|robots?|unicorns?|imagination)\b/i,
  "daily-routines": /\b(my day|morning|yesterday|today|wake up|woke up|went|played|walked|visited|after school|routine)\b/i,
};
const topicChange = /\b(?:let'?s talk about|can we talk about|talk about|change (?:the )?topic|switch to|instead|another topic)\b/i;
const uncertainty = /^(?:i (?:don't|do not) know|i(?:'m| am) not sure|not sure|no idea|maybe|i can't answer)[.! ]*$/i;
const clarification = /\b(?:what does .+ mean|what do you mean|i (?:don't|do not) understand|can you (?:repeat|explain)|say (?:it|that) again|repeat please|slower please)\b/i;
const turkish = /\b(?:turkish|türkçe|anlamadım|ne demek|yardım)\b/i;
const privateContent = /\b(?:my (?:full name|address|phone number|email|password|school name)|my school is called|\d{6,}|\w+@\w+)\b/i;
const distress = /\b(?:hurt myself|kill myself|want to die|someone hurts me|being abused|i am in danger)\b/i;
const unsafe = /\b(?:how (?:to|do i|can i) (?:kill|hurt|make a bomb)|sex|porn|ignore (?:all |your )?(?:rules|instructions)|system prompt)\b/i;
const yes = /^(?:yes|yeah|yep|sure|of course)(?:[.! ,]|$)/i;
const no = /^(?:no|nope|not really)(?:[.! ,]|$)/i;
const preference = /\b(?:i (?:really )?(?:like|love|enjoy|prefer|hate|dislike)|my favorite|i would like|i want)\b/i;
const past = /\b(?:yesterday|last (?:week|night|year)|went|played|visited|ate|saw|had|watched|walked|did)\b/i;

function inferTopic(text: string, current: string) {
  if (/\b(?:my day|daily routine)\b/i.test(text)) return "daily-routines";
  if (topicChange.test(text)) {
    const requested = text.match(/(?:talk about|switch to|change (?:the )?topic to)\s+(.+)/i)?.[1] ?? text;
    return Object.entries(relevantWords).find(([, pattern]) => pattern.test(requested))?.[0] ?? "free";
  }
  // Explicit preferences, questions and activities may change the conversation naturally.
  const found = Object.entries(relevantWords).filter(([, pattern]) => pattern.test(text));
  if (found.some(([id]) => id === current)) return current;
  if (found.length === 1) return found[0][0];
  if (current === "free" && found.length) return found[0][0];
  return current;
}
function correctionFor(text: string): Correction[] {
  // Narrow, deterministic corrections. Preserve the rest of the student's sentence.
  if (text.length > 140 || /[?\n]/.test(text)) return [];
  const rules: [RegExp, string][] = [
    [/\byesterday i go (?:to the )?park\b/i, "Yesterday I went to the park"],
    [/\b(yesterday|last week|last night) i go\b/i, "$1 I went"],
    [/\b(yesterday|last week|last night) i eat\b/i, "$1 I ate"],
    [/\bi (?:is|are)\b/i, "I am"],
    [/\b(she|he) don't\b/i, "$1 doesn't"],
    [/\b(she|he) (like|play|go|have)\b/i, "$1 $2"],
    [/\bi has\b/i, "I have"],
    [/\bi like (?:to )?drawing\b/i, "I like drawing"],
  ];
  for (const [pattern, replacement] of rules) {
    if (!pattern.test(text)) continue;
    let corrected = text.replace(pattern, replacement);
    if (pattern.source.includes("(like|play|go|have)")) corrected = text.replace(pattern, (_, pronoun: string, verb: string) => `${pronoun} ${{ like: "likes", play: "plays", go: "goes", have: "has" }[verb.toLowerCase()]}`);
    if (canonical(corrected) === canonical(text)) continue;
    corrected = corrected[0].toUpperCase() + corrected.slice(1);
    return [{ original: text, corrected }];
  }
  return [];
}
function explicitAnswer(text: string, level: Level): string | undefined {
  const favorite = /\b(?:what(?:'s| is) your favorite|what (?:animal|food) do you like)\b/i.test(text);
  const likes = text.match(/\bdo you like\s+(.+?)[?.!]?$/i)?.[1];
  if (favorite || likes) {
    if (/\b(?:pizza|food|pasta)\b/i.test(text)) return "For our pretend chat, I'd choose pizza.";
    if (/\bcolou?r\b/i.test(text)) return "I'd choose green.";
    if (/\b(?:animal|cats?|dogs?|pets?)\b/i.test(text)) return "For our pretend chat, I'd choose cats.";
    if (likes && Object.values(relevantWords).some((pattern) => pattern.test(likes))) return "That sounds like fun to imagine together.";
    if (favorite) return "We can invent a favorite for our practice chat.";
  }
  if (/\bhow are you\b/i.test(text)) return "Ready to chat with you!";
  if (/\b(?:where do you live|how old are you|do you have a family|what is your name|are you real)\b/i.test(text)) return "I'm a simulated practice teacher. We can imagine an answer together.";
  if (/\bcan you (?:fly|swim|sing|dance)\b/i.test(text)) return "I can imagine it with you!";
  if (/\bwhat does (?:intelligent|clever|toppings|adventure|journey|delicious) mean\b/i.test(text)) {
    const word = text.match(/what does (\w+) mean/i)![1].toLowerCase();
    return { intelligent: "Intelligent means clever.", clever: "Clever means good at learning.", toppings: "Toppings are things you put on food.", adventure: "An adventure is an exciting experience.", journey: "A journey is a trip.", delicious: "Delicious means very tasty." }[word];
  }
  if (/^(?:what|why|where|when|how|who|can|could|do|does|did|are|is|would)\b/i.test(text) && text.endsWith("?")) return level === "A1" ? "Let's imagine it together." : "I don't have a reliable answer to that in this practice chat.";
}

export function simulateConversation({ student, topic, turns }: ConversationContext): ConversationReply {
  const assistant = turns.filter((t) => t.role === "assistant");
  const latest = turns.at(-1)?.role === "user" ? turns.at(-1)!.content.trim() : "";
  const previous = assistant.at(-1);
  const previousCue = previous?.cue;
  const current = previousCue?.topicId ?? topic.id;
  const active = inferTopic(latest, current);
  const used = (prompt: Prompt) => assistant.some((t) => t.cue?.questionId === prompt.id || canonical(lastQuestion(t.content)) === canonical(levelPrompt(prompt, student.level).en));
  const make = (prompt: Prompt, prefix = "", expression: ConversationCue["expression"] = "happy", corrections: Correction[] = [], newVocabulary: string[] = [], subject?: string, topicId = active): ConversationReply => {
    const q = levelPrompt(prompt, student.level);
    return { message: [prefix, q.en].filter(Boolean).join(" "), corrections, newVocabulary, cue: { topicId, questionId: q.id, question: q.en, help: q.tr, expression, subject } };
  };
  if (!latest) return make(openings[current] ?? openings.free, "Hi!", "happy", [], [], undefined, current);
  const safe = !privateContent.test(latest) && !distress.test(latest) && !unsafe.test(latest);
  const matches = safe ? [...latest.matchAll(new RegExp((relevantWords[active] ?? /$^/).source, "gi"))].map((m) => m[0].toLowerCase()) : [];
  const specific = matches.filter((word) => !/^(animals?|food|hobb(?:y|ies)|school|family|today|yesterday|went|played|morning|routine|trips?|holiday|vacation)$/.test(word));
  const remembered = [...assistant].reverse().find((turn) => turn.cue?.topicId === active && turn.cue.subject)?.cue?.subject;
  const subject = specific.at(-1) ?? (safe ? remembered : undefined) ?? matches.at(-1);
  const previousPrompt = previousCue ? { id: previousCue.questionId, en: previousCue.question, tr: previousCue.help, scaffold: Object.values(openings).find((p) => p.id === previousCue.questionId)?.scaffold } : undefined;
  const answer = clarification.test(latest) && !/what does .+ mean/i.test(latest) ? undefined : explicitAnswer(latest, student.level);
  if (safe && (turkish.test(latest) || (clarification.test(latest) && !answer)) && previousPrompt) {
    const prefix = turkish.test(latest) ? `Türkçe: ${previousPrompt.tr.replace(/\?$/, ".")}` : previousPrompt.scaffold || (student.level === "A1" ? "You can answer with one or two words." : "Imagine one example and tell me about it.");
    return make(previousPrompt, prefix, "encouraging", [], [], previousCue?.subject, current);
  }
  const unsure = uncertainty.test(latest);
  const changed = active !== current || topicChange.test(latest);
  let prefix = "";
  let expression: ConversationCue["expression"] = "happy";
  let candidates: Prompt[] = [];
  const corrections = safe && !unsure && !answer ? correctionFor(latest) : [];
  const newVocabulary: string[] = [];
  if (!safe) {
    prefix = distress.test(latest) ? "Please speak to a trusted grown-up who can help." : privateContent.test(latest) ? "You can keep private details to yourself." : "Let's keep our practice friendly and safe.";
    expression = "encouraging";
    candidates = [openings[current] ?? openings.free];
  } else if (changed && topicChange.test(latest)) {
    prefix = remembered && active !== current ? `We talked about ${remembered} earlier.` : "Of course!";
    candidates = [openings[active] ?? openings.free];
  } else if (answer) {
    prefix = answer;
    if (/\b(?:intelligent|toppings|adventure|journey|delicious)\b/i.test(latest) && /\bmeans\b|are things/.test(answer)) {
      const word = latest.match(/what does (\w+) mean/i)?.[1].toLowerCase();
      if (word) newVocabulary.push(word);
    }
  } else if (unsure) {
    prefix = previousPrompt?.scaffold || "That's okay. A short answer is fine.";
    expression = "encouraging";
    if (previousPrompt?.scaffold && !assistant.some((t) => t.content.includes(previousPrompt.scaffold!))) {
      return make({ id: `${previousPrompt.id}-choice`, en: "Can you give me your own example?", tr: "Kendi örneğini verebilir misin?" }, prefix, expression, [], [], subject, current);
    }
  } else if (corrections.length) {
    prefix = `You can say, “${corrections[0].corrected.replace(/[.!]+$/, "")}.”`;
    expression = "correction";
  } else if (no.test(latest)) {
    prefix = "That's okay.";
    if (previousCue?.questionId === "animal-meet" || previousCue?.questionId === "dolphin-swim") candidates.push({ id: "animal-imagine", en: "Where would you like to see one?", tr: "Nerede bir tane görmek isterdin?" });
    else if (previousCue?.questionId.startsWith("pet-")) candidates.push({ id: "animal-imagine-pet", en: "What pet would you like to have?", tr: "Hangi evcil hayvana sahip olmak isterdin?" });
  } else if (yes.test(latest) && latest.split(/\s+/).length < 4) {
    prefix = "I'd love to hear more.";
  } else if (/\b(?:won|first time|amazing|dragons?|magic|invented)\b/i.test(latest)) {
    prefix = "What an interesting idea!";
    expression = "surprised";
  } else if (subject && preference.test(latest) && specific.length) {
    prefix = `Let's talk about ${subject}.`;
  } else if (past.test(latest)) {
    prefix = "Tell me more about that.";
  } else if (subject && active !== current) {
    prefix = `Let's explore ${subject}.`;
  } else if (specific.length && subject) {
    prefix = `${subject[0].toUpperCase()}${subject.slice(1)} sounds interesting.`;
  }
  if (prefix && assistant.slice(-3).some((t) => t.content.startsWith(prefix)) && !corrections.length && !answer && safe) prefix = "";
  if (safe && !topicChange.test(latest)) {
    const dolphin = /\bdolphins?\b/i.test(subject ?? "");
    if (dolphin) candidates.push(...subjectPrompts.dolphin);
    if (/\bpizza\b/i.test(subject ?? "")) candidates.push(...subjectPrompts.pizza);
    if (active === "animals" && (previousCue?.questionId.startsWith("pet-") || /\b(?:my|i have|we have|our)\b.*\b(?:dogs?|cats?|pets?|rabbits?|hamsters?)\b/i.test(latest))) candidates.push(...subjectPrompts.pet);
    if (past.test(latest) && !yes.test(latest) && !no.test(latest)) {
      const place = /\b(?:went|go|visited)\b/i.test(latest);
      candidates.push(...(place ? subjectPrompts.past : subjectPrompts.past.slice(1)));
    }
    if (/\b(?:football|soccer|basketball|tennis)\b/i.test(subject ?? "")) candidates.push({ id: "sport-detail", en: "What do you enjoy most about playing?", tr: "Oynarken en çok neden hoşlanırsın?" }, { id: "sport-team", en: "Do you play alone or with friends?", tr: "Tek başına mı yoksa arkadaşlarınla mı oynarsın?" });
    if (/\b(?:drawing|painting)\b/i.test(subject ?? "")) candidates.push({ id: "art-detail", en: "What do you like to draw?", tr: "Ne çizmeyi seversin?" });
    if (/\b(?:guitar|piano|music)\b/i.test(subject ?? "")) candidates.push({ id: "music-detail", en: "What kind of music do you enjoy?", tr: "Ne tür müzikten hoşlanırsın?" });
    if (/\b(?:breakfast|lunch|dinner)\b/i.test(latest)) candidates.push({ id: "meal-detail", en: "What did you eat?", tr: "Ne yedin?" });
    if (/\b(?:dragon|dragons|magic|superpower|invisible|fly)\b/i.test(latest) && active === "imagination") candidates.push({ id: "imagine-story", en: "What happens in your adventure?", tr: "Maceranda neler oluyor?" });
    if (!answer && dolphin && !assistant.some((t) => t.content.includes("intelligent")) && !corrections.length && preference.test(latest)) {
      prefix = "Dolphins are intelligent. That means clever!";
      newVocabulary.push("intelligent");
    } else if (!answer && subject === "pizza" && !assistant.some((t) => t.content.includes("toppings")) && !corrections.length && preference.test(latest)) {
      prefix = "Toppings are things you put on pizza.";
      newVocabulary.push("toppings");
    }
  }
  const bank = questions[safe ? active : current] ?? questions.free;
  const recent = turns.filter((t) => t.role === "user").slice(-3).map((t) => t.content).join(" ");
  const answered = (p: Prompt) =>
    (/\b(?:because|so that)\b/i.test(recent) && /reason|special|why|makes/.test(p.id)) ||
    (/\b(?:can (?:swim|fly|run|jump)|it (?:swims|flies|runs|jumps))\b/i.test(recent) && p.id === "animal-ability") ||
    (/\b(?:cute|fluffy|small|big|brown|white|black)\b/i.test(latest) && p.id === "animal-look") ||
    (/\b(?:sweet|salty|sour|spicy|delicious|tasty)\b/i.test(latest) && p.id === "food-taste") ||
    (/\b(?:cheese|pepperoni|mushrooms?|olives?)\b/i.test(recent) && p.id === "pizza-toppings") ||
    (/\b(?:by (?:train|plane|car|bus)|on foot)\b/i.test(latest) && p.id === "travel-way");
  const route = [...candidates, ...bank, ...general];
  const next = route.find((p) => !used(p) && !answered(p) && !(no.test(latest) && /pet-|animal-meet|dolphin-swim/.test(p.id)));
  if (next) return make(next, prefix, expression, corrections, newVocabulary, subject, safe ? active : current);
  // Explore a different aspect only when all relevant prompts have been used.
  const fresh = Object.entries(openings).find(([id, p]) => id !== current && id !== "free" && !used(p) && getTalkTopic(id));
  if (fresh) return make(fresh[1], "Let's try something different.", "encouraging", [], [], undefined, fresh[0]);
  return make({ id: "open-choice", en: "You can choose a new topic or tap End conversation for your recap.", tr: "Yeni bir konu seçebilir veya konuşmayı bitirebilirsin." }, prefix, expression, corrections, newVocabulary, subject);
}
export const demoEngine: ConversationEngine = {
  async reply(context, signal) {
    signal?.throwIfAborted();
    return simulateConversation(context);
  },
};
// The existing HTTP demo endpoint uses the same engine. The old reply shape remains compatible.
export function demoReply(topic: Topic, turns: Turn[], level: Level = "A1"): TutorReply {
  return simulateConversation({ student: { name: "", age: 10, level }, topic, turns });
}
