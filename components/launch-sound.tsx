"use client";

import { Pause, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function LaunchSound() {
  const audio = useRef<HTMLAudioElement>(null);
  const attempted = useRef(false);
  const [state, setState] = useState<"idle" | "playing" | "blocked" | "failed">("idle");

  useEffect(() => {
    const media = audio.current;
    if (!media || attempted.current) return;
    attempted.current = true;
    void media.play().catch(error => setState(error?.name === "NotAllowedError" ? "blocked" : "failed"));
  }, []);

  function toggle() {
    const media = audio.current;
    if (!media) return;
    if (!media.paused) { media.pause(); return; }
    media.currentTime = 0;
    void media.play().catch(error => setState(error?.name === "NotAllowedError" ? "blocked" : "failed"));
  }

  return <>
    <audio ref={audio} preload="auto" onPlaying={() => setState("playing")} onPause={() => setState("idle")} onEnded={() => setState("idle")}>
      <source src="/launch.ogg" type={'audio/ogg; codecs="opus"'} />
      <source src="/launch.mp3" type="audio/mpeg" />
    </audio>
    <button className="sound-button button quiet" type="button" onClick={toggle} aria-label={state === "playing" ? "Pause intro" : "Play intro"} disabled={state === "failed"}>
      {state === "playing" ? <Pause size={17} /> : <Volume2 size={17} />}
      <span>{state === "playing" ? "Pause intro" : state === "failed" ? "Intro unavailable" : "Play intro"}</span>
    </button>
  </>;
}
