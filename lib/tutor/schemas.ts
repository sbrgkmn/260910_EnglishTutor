const strings = { type: "array", items: { type: "string" } };
const corrections = {
  type: "array",
  items: {
    type: "object",
    properties: { original: { type: "string" }, corrected: { type: "string" } },
    required: ["original", "corrected"],
    additionalProperties: false,
  },
};
export const replySchema = {
  type: "object",
  properties: {
    message: { type: "string" },
    corrections,
    newVocabulary: strings,
  },
  required: ["message", "corrections", "newVocabulary"],
  additionalProperties: false,
};
export const reportSchema = {
  type: "object",
  properties: {
    vocabularyPracticed: strings,
    importantCorrections: corrections,
    newVocabulary: strings,
    strengths: strings,
    practiceRecommendation: { type: "string" },
  },
  required: [
    "vocabularyPracticed",
    "importantCorrections",
    "newVocabulary",
    "strengths",
    "practiceRecommendation",
  ],
  additionalProperties: false,
};

export const conversationReplySchema = {
  ...replySchema,
  properties: {
    ...replySchema.properties,
    cue: {
      type: "object",
      properties: {
        topicId: { type: "string", enum: ["free", "daily-routines", "animals", "food", "school", "family", "hobbies", "holiday", "imagination"] },
        questionId: { type: "string" },
        question: { type: "string" },
        help: { type: "string" },
        expression: { type: "string", enum: ["neutral", "happy", "encouraging", "correction", "surprised"] },
        subject: { type: "string" },
      },
      required: ["topicId", "questionId", "question", "help", "expression", "subject"],
      additionalProperties: false,
    },
  },
  required: [...replySchema.required, "cue"],
};
