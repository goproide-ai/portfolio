"use client";

/**
 * One music at a time on the Sleev page. The microsite plays its own track
 * from the first gesture over it (even a mouse move), which would sound over
 * the Christmas carols. While the carols play, that stray start is turned
 * back off; a click on the microsite's music button is a choice, and fades
 * the carols out instead. Carols switched on later quiet the microsite's
 * track. Without the carols nothing changes.
 */

import { useEffect, useRef, type RefObject } from "react";
import { getCarolSnapshot, stopCarol, useCarol } from "@/components/carol/carol";

export function useSleevMusic(frameRef: RefObject<HTMLIFrameElement | null>) {
  const quietSite = useRef<(() => void) | null>(null);
  const carolPlaying = useCarol().playing;

  useEffect(() => {
    if (carolPlaying) quietSite.current?.();
  }, [carolPlaying]);

  useEffect(() => {
    const iframe = frameRef.current;
    if (!iframe) return;
    let detach = () => {};
    const attach = () => {
      detach();
      detach = () => {};
      quietSite.current = null;
      let doc: Document | null = null;
      try {
        doc = iframe.contentDocument;
      } catch {
        return;
      }
      // (elements of the frame's own realm: no instanceof checks across windows)
      const audio = doc?.getElementById("bg-audio") as HTMLAudioElement | null;
      const toggle = doc?.getElementById("audio-toggle");
      if (!audio || audio.tagName !== "AUDIO" || !toggle) return;
      let chosenAt = -Infinity;
      let quieting = false;
      // the microsite's own button switches its track off and shows it muted
      const quiet = () => {
        if (audio.paused) return;
        quieting = true;
        toggle.click();
        quieting = false;
      };
      const onToggle = () => {
        if (!quieting) chosenAt = performance.now();
      };
      const onPlaying = () => {
        if (!getCarolSnapshot().playing) return;
        if (performance.now() - chosenAt < 1500) stopCarol();
        // (after the microsite has marked its track as on, so that its button turns it off)
        else window.setTimeout(quiet, 0);
      };
      toggle.addEventListener("click", onToggle, true);
      audio.addEventListener("playing", onPlaying);
      quietSite.current = quiet;
      detach = () => {
        toggle.removeEventListener("click", onToggle, true);
        audio.removeEventListener("playing", onPlaying);
      };
      // a gesture may have started it before this was listening
      if (!audio.paused && getCarolSnapshot().playing) window.setTimeout(quiet, 0);
    };
    // Listen as soon as the frame's page is parsed (its load waits for every
    // picture), and again whenever the frame loads a page.
    const parsed = () => {
      try {
        const doc = iframe.contentDocument;
        return !!doc && doc.readyState !== "loading" && doc.URL !== "about:blank";
      } catch {
        return false;
      }
    };
    iframe.addEventListener("load", attach);
    let tries = 0;
    const poll = window.setInterval(() => {
      if (parsed()) attach();
      if (parsed() || ++tries > 80) window.clearInterval(poll);
    }, 150);
    return () => {
      window.clearInterval(poll);
      iframe.removeEventListener("load", attach);
      detach();
      quietSite.current = null;
    };
  }, [frameRef]);
}
