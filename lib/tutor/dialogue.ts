import type { Level } from "../types";

export type Prompt = { id: string; en: string; tr: string; scaffold?: string };
const p = (id: string, en: string, tr: string, scaffold?: string): Prompt => ({ id, en, tr, scaffold });

// Authored bilingual prompts form a vocabulary of possible conversational moves.
// The engine chooses by intent and subject, keeping track of used moves.
export const openings: Record<string, Prompt> = {
  free: p("free-open", "What would you like to talk about today?", "Bugün ne hakkında konuşmak istersin?", "For example, say: I like animals."),
  "daily-routines": p("day-open", "What did you do today?", "Bugün ne yaptın?", "You can say: I played outside."),
  animals: p("animal-open", "What is your favorite animal?", "En sevdiğin hayvan hangisi?", "You can say: I like cats."),
  food: p("food-open", "What food do you love?", "Hangi yemeği çok seversin?", "For example: I love pasta."),
  school: p("school-open", "What do you enjoy learning?", "Ne öğrenmeyi seversin?", "You can say: I like art."),
  family: p("family-open", "What do you like to do with people at home?", "Evdeki insanlarla ne yapmayı seversin?", "For example: We play games."),
  hobbies: p("hobby-open", "What do you like doing for fun?", "Eğlenmek için ne yapmayı seversin?", "You can say: I like drawing."),
  holiday: p("travel-open", "Where would you like to go on a trip?", "Bir geziye nereye gitmek istersin?", "For example: I want to go to the beach."),
  imagination: p("imagine-open", "If you had a magic power, what would it be?", "Sihirli bir gücün olsaydı, bu ne olurdu?", "You can say: I would fly."),
  home: p("home-open", "What would your dream room look like?", "Hayalindeki oda nasıl görünürdü?"),
  "my-town": p("town-open", "What places do you like in a town?", "Bir kasabada hangi yerleri seversin?"),
};
export const questions: Record<string, Prompt[]> = {
  animals: [p("animal-reason", "What do you like about that animal?", "O hayvanın nesini seviyorsun?"), p("animal-ability", "What can it do?", "O hayvan ne yapabilir?"), p("animal-look", "What does it look like?", "Nasıl görünüyor?"), p("animal-meet", "Have you ever seen one?", "Hiç o hayvandan gördün mü?"), p("animal-food", "What does it eat?", "Ne yer?"), p("animal-home", "Where does it live?", "Nerede yaşar?")],
  food: [p("food-taste", "What does it taste like?", "Tadı nasıl?"), p("food-make", "How would you make it?", "Onu nasıl yapardın?"), p("food-time", "When do you like eating it?", "Onu ne zaman yemeyi seversin?"), p("food-share", "What would you bring to a picnic?", "Pikniğe ne getirirdin?"), p("food-new", "What new food would you try?", "Hangi yeni yemeği denemek isterdin?")],
  "daily-routines": [p("day-next", "What did you do next?", "Sonra ne yaptın?"), p("day-best", "What was the best part of your day?", "Günün en güzel kısmı neydi?"), p("day-morning", "What do you usually do in the morning?", "Sabahları genelde ne yaparsın?"), p("day-tomorrow", "What would you like to do tomorrow?", "Yarın ne yapmak istersin?")],
  hobbies: [p("hobby-reason", "What makes it fun?", "Onu eğlenceli yapan ne?"), p("hobby-skill", "What are you learning to do?", "Ne yapmayı öğreniyorsun?"), p("hobby-time", "When do you usually do it?", "Genelde ne zaman yaparsın?"), p("hobby-teach", "How would you teach a beginner?", "Yeni başlayan birine nasıl öğretirdin?"), p("hobby-new", "What else would you like to try?", "Başka ne denemek isterdin?")],
  school: [p("school-reason", "What makes that interesting?", "Onu ilginç yapan ne?"), p("school-example", "What did you learn recently?", "Son zamanlarda ne öğrendin?"), p("school-project", "What would you make for a class project?", "Bir sınıf projesi için ne yapardın?"), p("school-teach", "What would you teach if you were the teacher?", "Öğretmen olsaydın ne öğretirdin?")],
  family: [p("family-activity", "What do you enjoy doing together?", "Birlikte ne yapmaktan hoşlanırsınız?"), p("family-help", "How do you like to help at home?", "Evde nasıl yardım etmeyi seversin?"), p("family-weekend", "What could you do together this weekend?", "Bu hafta sonu birlikte ne yapabilirsiniz?"), p("family-game", "What game would you teach someone?", "Birine hangi oyunu öğretirdin?")],
  holiday: [p("travel-place", "What would you do there?", "Orada ne yapardın?"), p("travel-way", "How would you get there?", "Oraya nasıl giderdin?"), p("travel-pack", "What would you take with you?", "Yanına ne alırdın?"), p("travel-memory", "What would you take a picture of?", "Neyin fotoğrafını çekerdin?")],
  imagination: [p("magic-use", "How would you use your power?", "Gücünü nasıl kullanırdın?"), p("magic-place", "Where would your adventure begin?", "Maceran nerede başlardı?"), p("magic-friend", "Who would join your adventure?", "Macerana kim katılırdı?"), p("magic-create", "What would you invent?", "Ne icat ederdin?")],
  free: [p("free-interest", "What do you enjoy about it?", "Onun nesinden hoşlanıyorsun?"), p("free-example", "Can you tell me more about that?", "Bunun hakkında daha fazla anlatabilir misin?"), p("free-next", "What would you like to try next?", "Sırada ne denemek istersin?")],
};
export const general = [p("detail", "Can you tell me a little more?", "Biraz daha anlatabilir misin?"), p("example", "Can you give me an example?", "Bir örnek verebilir misin?"), p("reason", "What makes that special for you?", "Bunu senin için özel yapan ne?"), p("different", "What would you do differently next time?", "Bir dahaki sefere neyi farklı yapardın?"), p("future", "What would you like to try next?", "Sırada ne denemek istersin?"), p("compare", "How is that different from what you usually do?", "Bu, genellikle yaptığından nasıl farklı?"), p("recommend", "What would you tell a friend about it?", "Bir arkadaşına bunun hakkında ne söylerdin?")];
export const subjectPrompts = {
  pet: [p("pet-name", "What is your pet like?", "Evcil hayvanın nasıl?"), p("pet-play", "What do you like doing with your pet?", "Evcil hayvanınla ne yapmayı seversin?"), p("pet-care", "How do you care for it?", "Onun bakımını nasıl yaparsın?")],
  pizza: [p("pizza-toppings", "What do you like on your pizza?", "Pizzanın üzerinde ne seversin?"), p("pizza-make", "What would you put on a pizza you made?", "Kendi pizzana ne koyardın?")],
  dolphin: [p("dolphin-reason", "Why do you like dolphins?", "Yunusları neden seviyorsun?"), p("dolphin-swim", "Have you ever seen one in real life?", "Gerçek hayatta hiç yunus gördün mü?")],
  past: [p("past-detail", "What did you do there?", "Orada ne yaptın?"), p("past-with", "What was the best part?", "En güzel kısmı neydi?"), p("past-next", "What happened next?", "Sonra ne oldu?")],
};
export function levelPrompt(prompt: Prompt, level: Level): Prompt {
  if (level === "A1" && prompt.id === "imagine-open") return p(prompt.id, "What magic power do you want?", "Hangi sihirli gücü istersin?", "You can say: I want to fly.");
  if (level === "A1" && prompt.id === "travel-open") return p(prompt.id, "Where do you want to go?", "Nereye gitmek istersin?", prompt.scaffold);
  if (level === "A1" && prompt.id === "free-open") return p(prompt.id, "What do you like talking about?", "Ne hakkında konuşmayı seversin?", prompt.scaffold);
  return prompt;
}
