"use client";
import { useEffect, useRef, useState } from "react";
import { spriteManifest, teacherBody, teacherMotion, transitionFrames } from "@/lib/teacher/spriteManifest";
import type { TeacherState } from "@/lib/teacher/teacherState";
import type { MouthShape } from "@/lib/voice/visemes";
export function TeacherSprite({
  state,
  talking = false,
  animated = false,
  audioLevel,
  mouthShape,
}: {
  state: TeacherState;
  talking?: boolean;
  animated?: boolean;
  audioLevel?: number;
  mouthShape?: MouthShape;
}) {
  const previous = useRef<TeacherState>("neutral");
  const [src, setSrc] = useState(spriteManifest.poses.neutral[0].src);
  const [old, setOld] = useState(src);
  const [fadeMs, setFadeMs] = useState(400);
  const currentSrc = useRef(src);
  const [motionReady, setMotionReady] = useState(false);
  const motionActive = animated && motionReady && (talking || state === "neutral");
  useEffect(() => {
    if (!animated) return;
    let live = true;
    const images = Object.values(teacherMotion).map((path) => {
      const image = new Image();
      image.src = path;
      return image.decode();
    });
    void Promise.all(images).then(() => { if (live) setMotionReady(true); }).catch(() => {});
    return () => { live = false; };
  }, [animated]);
  useEffect(() => {
    Object.values(spriteManifest.poses)
      .flat()
      .forEach((frame) => {
        const image = new Image();
        image.src = frame.src;
      });
  }, []);
  useEffect(() => {
    const frames = motionActive
      ? [{ src: teacherMotion.rest, duration: 220 }]
      : transitionFrames(previous.current, state);
    previous.current = state;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let elapsed = 0;
    (reduced ? [frames.at(-1)!] : frames).forEach((frame) => {
      timers.push(
        setTimeout(() => {
          if (currentSrc.current === frame.src) return;
          setFadeMs(reduced ? 0 : Math.min(220, frame.duration));
          setOld(currentSrc.current);
          currentSrc.current = frame.src;
          setSrc(frame.src);
        }, elapsed),
      );
      elapsed += frame.duration;
    });
    return () => timers.forEach(clearTimeout);
  }, [state, motionActive]);
  return (
    <div
      className={`teacher-sprite pose-${state} ${talking ? "is-talking" : ""}`}
      role="img"
      data-teacher-state={state}
      aria-label={`Teacher: ${state}`}
    >
      <div className="teacher-sprite-frames" aria-hidden="true">
        <img className="teacher-body" src={teacherBody} alt="" />
        <div className="teacher-face-frames">
          {old !== src && <img key={`previous-${src}`} className="pose-back" style={{ animationDuration: `${fadeMs}ms` }} src={old} alt="" />}
          <img
            key={src}
            className="pose-front"
            style={{ animationDuration: `${fadeMs}ms` }}
            src={src}
            alt=""
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = spriteManifest.poses.neutral[0].src;
            }}
          />
          {animated && motionReady && (
            <div className={`teacher-motion ${motionActive && src === teacherMotion.rest ? "motion-visible" : ""} ${talking ? mouthShape ? "speech-timed" : audioLevel === undefined ? "speech-loop" : "speech-meter" : "idle-blink"}`} data-mouth={mouthShape ?? (audioLevel === undefined || audioLevel < 0.07 ? "rest" : audioLevel < 0.34 ? "round" : "open")}>
              {(["round", "open", "closed", "fv", "wide", "th"] as const).map((shape) => (
                <img key={shape} className={`motion-${shape}`} src={teacherMotion[shape]} alt="" />
              ))}
              <img className="motion-blink" src={teacherMotion.blink} alt="" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
