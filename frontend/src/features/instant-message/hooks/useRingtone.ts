import { useEffect } from "react";

interface AudioContextLike {
  createOscillator: () => {
    type: OscillatorType;
    frequency: { setValueAtTime: (value: number, startTime: number) => void };
    connect: (node: unknown) => void;
    start: (when?: number) => void;
    stop: (when?: number) => void;
  };
  createGain: () => {
    gain: {
      setValueAtTime: (value: number, startTime: number) => void;
      exponentialRampToValueAtTime: (value: number, endTime: number) => void;
    };
    connect: (node: unknown) => void;
  };
  currentTime: number;
  destination: unknown;
  close?: () => Promise<void> | void;
}

function resolveAudioContextCtor(): (new () => AudioContextLike) | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export function useRingtone(active: boolean, muted: boolean): void {
  useEffect(() => {
    if (!active || muted) {
      return;
    }
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) {
      return;
    }

    let ctx: AudioContextLike | null = null;
    try {
      ctx = new Ctor();
    } catch {
      return;
    }

    const playChime = () => {
      if (!ctx) return;
      try {
        const now = ctx.currentTime;
        const notes = [587.33, 783.99];
        notes.forEach((freq, idx) => {
          if (!ctx) return;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          const start = now + idx * 0.19;
          osc.type = "sine";
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.exponentialRampToValueAtTime(0.06, start + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.38);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + 0.4);
        });
      } catch {
        // Ignore browser autoplay restrictions.
      }
    };

    playChime();
    const timer = window.setInterval(playChime, 2600);
    return () => {
      window.clearInterval(timer);
      try {
        void ctx?.close?.();
      } catch {
        // Ignore teardown failures.
      }
    };
  }, [active, muted]);
}
