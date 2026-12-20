import type { TutorState } from "@/lib/types";
import type { EvaluationResult } from "@/lib/activities/activityTypes";
import { teacherStateFor, type TeacherState } from "@/lib/teacher/teacherState";
import type { MouthShape } from "@/lib/voice/visemes";
import { TeacherSprite } from "./TeacherSprite";
export function TeacherAvatar({
  state,
  result,
  complete = false,
  override,
  audioLevel,
  mouthShape,
  hearing = true,
}: {
  state: TutorState;
  result?: EvaluationResult | null;
  complete?: boolean;
  override?: TeacherState;
  audioLevel?: number;
  mouthShape?: MouthShape;
  hearing?: boolean;
}) {
  return (
    <TeacherSprite
      state={override || (state === "LISTENING" && !hearing ? "neutral" : teacherStateFor(state, result, complete))}
      talking={state === "SPEAKING"}
      animated={!override}
      audioLevel={audioLevel}
      mouthShape={mouthShape}
    />
  );
}
