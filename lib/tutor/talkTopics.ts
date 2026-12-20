import { getTopic, type Topic } from "./topics";

// Conversation topics are independent of the six picture-game topics.
const reuse = (id: string, title?: string): Topic => {
  const topic = getTopic(id)!;
  return { ...topic, title: title ?? topic.title };
};
export const talkTopics: Topic[] = [
  { id: "free", title: "Free Conversation", description: "Talk about anything you enjoy.", starterQuestions: ["What would you like to talk about today?"], followUpQuestions: [], targetVocabulary: ["today", "favorite", "because", "interesting"], grammarFocus: "Natural conversation", level: ["A1", "A2", "B1"], icon: "chat", color: "mint" },
  reuse("daily-routines", "My Day"),
  reuse("animals"), reuse("food"), reuse("school"), reuse("family"), reuse("hobbies"), reuse("holiday", "Travel"),
  { id: "imagination", title: "Imagination", description: "Make up a little adventure.", starterQuestions: ["If you could have a magic power, what would it be?"], followUpQuestions: [], targetVocabulary: ["magic", "dragon", "fly", "invent", "adventure"], grammarFocus: "Can, would, imagined situations", level: ["A1", "A2", "B1"], icon: "sparkles", color: "lilac" },
  { id: "surprise", title: "Surprise Me", description: "Discover a conversation topic.", starterQuestions: [], followUpQuestions: [], targetVocabulary: [], grammarFocus: "Natural conversation", level: ["A1", "A2", "B1"], icon: "sparkles", color: "yellow" },
];
export const getTalkTopic = (id: string) => talkTopics.find((topic) => topic.id === id);
export function resolveTalkTopic(id: string, random = Math.random): Topic {
  const topic = getTalkTopic(id) ?? talkTopics[0];
  if (topic.id !== "surprise") return topic;
  const choices = talkTopics.filter((t) => t.id !== "surprise" && t.id !== "free");
  return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
}
