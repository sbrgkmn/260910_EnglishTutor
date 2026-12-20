// Local, pre-generated backgrounds. Match the starting topic and keep the
// scene stable for the session, even when the conversation changes subject.
const backdrops = {
  classroom: "/teacher/backdrops/classroom-v1.jpg",
  garden: "/teacher/backdrops/garden-v1.jpg",
  studio: "/teacher/backdrops/studio-v1.jpg",
  travel: "/teacher/backdrops/travel-v1.jpg",
};
const topics: Record<string, keyof typeof backdrops> = {
  animals: "garden",
  food: "studio",
  school: "classroom",
  home: "classroom",
  family: "classroom",
  hobbies: "studio",
  imagination: "studio",
  holiday: "travel",
  "my-town": "travel",
  "daily-routines": "garden",
};
export function teacherBackdrop(topicId: string, random = Math.random) {
  if (topics[topicId]) return backdrops[topics[topicId]];
  const scenes = Object.values(backdrops);
  return scenes[Math.min(scenes.length - 1, Math.floor(random() * scenes.length))];
}
