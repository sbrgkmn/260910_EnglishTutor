import test from "node:test";
import assert from "node:assert/strict";
import { simulateConversation } from "../lib/tutor/demo";
import { getTalkTopic, resolveTalkTopic, talkTopics } from "../lib/tutor/talkTopics";
import { conversationReport } from "../lib/tutor/report";
import { topics } from "../lib/tutor/topics";
import type { Level, Student, Turn } from "../lib/types";
const student: Student = { name: "Tester", age: 10, level: "A1" };
function chat(topicId: string, level: Level = "A1") {
  const topic = getTalkTopic(topicId)!;
  const turns: Turn[] = [];
  const respond = (text?: string) => {
    if (text) turns.push({ role: "user", content: text });
    const reply = simulateConversation({ student: { ...student, level }, topic, turns });
    turns.push({ role: "assistant", content: reply.message, corrections: reply.corrections, vocabulary: reply.newVocabulary, cue: reply.cue });
    assert.ok((reply.message.match(/\?/g) ?? []).length <= 1, reply.message);
    return reply;
  };
  return { topic, turns, respond, opening: respond() };
}

test("exactly ten conversation topics are independent of six picture topics", () => {
  assert.deepEqual(talkTopics.map((t) => t.title), ["Free Conversation", "My Day", "Animals", "Food", "School", "Family", "Hobbies", "Travel", "Imagination", "Surprise Me"]);
  assert.equal(topics.length, 6);
  assert.equal(resolveTalkTopic("surprise", () => 0).id, "daily-routines");
  for (const topic of talkTopics.filter((t) => t.id !== "surprise")) {
    assert.ok(chat(topic.id).opening.cue.help);
  }
});
test("dolphin preference introduces vocabulary, remembers the subject and avoids asking an answered ability", () => {
  const c = chat("animals");
  const reply = c.respond("My favorite animal is a dolphin.");
  assert.match(reply.message, /dolphins.*intelligent/i);
  assert.equal(reply.cue.subject, "dolphin");
  assert.deepEqual(reply.newVocabulary, ["intelligent"]);
  const reason = c.respond("Because they are clever and can swim.");
  assert.equal(reason.cue.subject, "dolphin");
  assert.notEqual(reason.cue.questionId, "animal-ability");
  assert.notEqual(reason.cue.questionId, reply.cue.questionId);
});
test("food preference follows the food, and a topping answer is acknowledged without asking twice", () => {
  const c = chat("food");
  assert.match(c.respond("I like pizza.").message, /toppings/i);
  const reply = c.respond("Cheese and mushrooms.");
  assert.equal(reply.cue.subject, "pizza");
  assert.notEqual(reply.cue.questionId, "pizza-toppings");
});
test("daily past tense follows a past experience and models one actual correction", () => {
  const c = chat("daily-routines");
  const reply = c.respond("Yesterday I go park with my mother.");
  assert.deepEqual(reply.corrections, [{ original: "Yesterday I go park with my mother.", corrected: "Yesterday I went to the park with my mother." }]);
  assert.match(reply.message, /What did you do there/);
  assert.equal(reply.cue.expression, "correction");
  assert.deepEqual(c.respond("I played football with friends.").corrections, []);
});
test("hobby branches are different for football, painting and piano", () => {
  const sport = chat("hobbies").respond("I enjoy football.");
  const art = chat("hobbies").respond("I love drawing.");
  const music = chat("hobbies").respond("I play piano.");
  assert.equal(sport.cue.questionId, "sport-detail");
  assert.equal(art.cue.questionId, "art-detail");
  assert.equal(music.cue.questionId, "music-detail");
});
test("yes and no create different follow-ups", () => {
  const c = chat("animals");
  c.respond("I like dolphins because they are clever.");
  for (let i = 0; i < 7 && !/seen one/.test(c.turns.at(-1)!.content); i++) c.respond("They are beautiful.");
  assert.match(c.turns.at(-1)!.content, /seen one/);
  const before = c.turns.slice();
  const positive = simulateConversation({ student, topic: c.topic, turns: [...before, { role: "user", content: "Yes." }] });
  const negative = simulateConversation({ student, topic: c.topic, turns: [...before, { role: "user", content: "No." }] });
  assert.notEqual(negative.cue.questionId, positive.cue.questionId);
  assert.match(negative.message, /where would you like to see/i);
});
test("student can switch topics, then return to an earlier subject", () => {
  const c = chat("animals");
  c.respond("I like cats.");
  assert.equal(c.respond("Let's talk about food instead.").cue.topicId, "food");
  c.respond("I love pizza.");
  const returned = c.respond("Can we talk about animals again?");
  assert.equal(returned.cue.topicId, "animals");
  assert.equal(returned.cue.subject, "cats");
  assert.match(returned.message, /cats earlier/);
  assert.notEqual(returned.cue.questionId, c.opening.cue.questionId);
});
test("teacher answers questions about herself and explains vocabulary", () => {
  const c = chat("food");
  assert.match(c.respond("What is your favorite food?").message, /pretend chat.*pizza/);
  assert.match(c.respond("What does delicious mean?").message, /very tasty/);
  assert.match(c.respond("How old are you?").message, /simulated practice teacher/);
});
test("uncertain student is given a concrete example; repeat and Turkish clarification retain the current question", () => {
  const c = chat("school");
  const unsure = c.respond("I don't know.");
  assert.equal(unsure.cue.expression, "encouraging");
  assert.match(unsure.message, /I like art/);
  const repeat = c.respond("Can you repeat please?");
  assert.equal(repeat.cue.questionId, unsure.cue.questionId);
  const help = c.respond("Türkçe lütfen");
  assert.equal(help.cue.questionId, repeat.cue.questionId);
  assert.ok(help.message.includes(repeat.cue.help.replace(/\?$/, ".")));
});
test("imagination is acknowledged as an imagined story with a surprised expression", () => {
  const c = chat("imagination");
  const reply = c.respond("I would fly with a dragon!");
  assert.equal(reply.cue.expression, "surprised");
  assert.match(reply.cue.question, /adventure|power/);
});
test("level changes the opening vocabulary and syntax", () => {
  assert.match(chat("holiday", "A1").opening.message, /Where do you want to go/);
  assert.match(chat("holiday", "B1").opening.message, /Where would you like to go/);
});
test("safe fallback handles private information without quoting it", () => {
  const c = chat("free");
  const reply = c.respond("My address is 123456 Secret Road.");
  assert.match(reply.message, /private details/);
  assert.doesNotMatch(reply.message, /Secret Road|123456/);
  assert.deepEqual(reply.corrections, []);
});
test("recap uses actual spoken words, student turns and corrections after subject changes", () => {
  const c = chat("free");
  c.respond("I like dolphins because they can swim.");
  c.respond("Let's talk about my day.");
  c.respond("Yesterday I go park.");
  const report = conversationReport(student, c.topic, c.turns, 72);
  assert.equal(report.duration, 72);
  assert.equal(report.studentTurns, 3);
  assert.ok(report.vocabularyPracticed.includes("dolphins"));
  assert.ok(report.vocabularyPracticed.includes("because"));
  assert.equal(report.importantCorrections.length, 1);
  assert.ok(report.nextTopic);
  assert.equal(report.source, "demo");
  assert.ok(!report.vocabularyPracticed.includes("toppings"));
});

test("live reply keeps the actual question when cue formatting differs and preserves a corrected fragment", async () => {
  const { validateConversationReply } = await import("../lib/tutor/liveReply");
  const raw = {
    message: "You can say, ‘Yesterday I saw a dolphin.’ What did it look like?",
    corrections: [{ original: "Yesterday I see a dolphin.", corrected: "Yesterday I saw a dolphin." }],
    newVocabulary: [],
    cue: { topicId: "animals", questionId: "appearance", question: "What did it look like", help: "Nasıl görünüyordu?", expression: "correction", subject: "dolphin" },
  };
  const turns: Turn[] = [{ role: "user", content: "Yesterday I see a dolphin." }];
  const result = validateConversationReply(raw, turns);
  assert.equal(result.cue.question, "What did it look like?");
  assert.equal(result.cue.help, raw.cue.help);
  assert.equal(result.corrections.length, 1);
  const opening = validateConversationReply({ ...raw, cue: { ...raw.cue, subject: "dolphin" } }, []);
  assert.equal(opening.cue.subject, "");
  assert.equal(validateConversationReply(opening, []).cue.subject, "");
});

test("live validation drops identical sentences, modality changes, and question paraphrases from corrections", async () => {
  const { validateConversationReply } = await import("../lib/tutor/liveReply");
  const raw = {
    message: "They swim very fast. I love pizza. Let's talk about food. What do you cook?",
    corrections: [
      { original: "They can swim very fast", corrected: "They swim very fast" },
      { original: "I love pizza", corrected: "I love pizza" },
      { original: "Can we talk about food?", corrected: "Let's talk about food." },
    ],
    newVocabulary: ["pizza", "cook"],
    cue: { topicId: "food", questionId: "cooking", question: "What do you cook?", help: "Ne pişirirsin?", expression: "happy", subject: "pizza" },
  };
  const result = validateConversationReply(raw, [{ role: "user", content: "They can swim very fast. I love pizza. Can we talk about food?" }]);
  assert.deepEqual(result.corrections, []);
  assert.deepEqual(result.newVocabulary, ["cook"]);
});
