import { it, expect, vi } from "vitest";
import {
  bindAvatarVoice,
  bindMouthLevel,
  routeAvatarMouthVisemes,
  routeAvatarVoice,
  routeAvatarSpeechEvent,
} from "../../../modules/character-visual/voiceRoute";
import { NEUTRAL_MOUTH_VISEMES } from "../../../modules/character-visual/mouthVisemes";
import type { AvatarSession } from "../../../modules/character-visual/contracts";

it("drives sprite mouths only for the speaking character and closes on finish and detach", () => {
  const a = vi.fn();
  const b = vi.fn();
  const offA = bindMouthLevel("sprite-A", a);
  const offB = bindMouthLevel("sprite-B", b);
  routeAvatarVoice("sprite-A", 0.7);
  expect(a).toHaveBeenLastCalledWith(0.7);
  expect(b).not.toHaveBeenCalled();
  routeAvatarSpeechEvent("sprite-A", "finished");
  expect(a).toHaveBeenLastCalledWith(0);
  offA();
  a.mockClear();
  routeAvatarVoice("sprite-A", 1);
  expect(a).not.toHaveBeenCalled();
  offB();
  expect(b).toHaveBeenLastCalledWith(0);
});

it("routes speech boundaries only to the voice's character, with optional adapter support", () => {
  const a = { capabilities: { mouth: false }, notifySpeechEvent: vi.fn() } as unknown as AvatarSession<
    unknown,
    unknown
  >;
  const b = { capabilities: { mouth: false }, notifySpeechEvent: vi.fn() } as unknown as AvatarSession<
    unknown,
    unknown
  >;
  const plain = { capabilities: { mouth: false } } as unknown as AvatarSession<unknown, unknown>;
  const unbind = [bindAvatarVoice("A", a), bindAvatarVoice("B", b), bindAvatarVoice("A", plain)];
  routeAvatarSpeechEvent("B", "started");
  routeAvatarSpeechEvent("B", "finished");
  expect(a.notifySpeechEvent).not.toHaveBeenCalled();
  expect(b.notifySpeechEvent).toHaveBeenNthCalledWith(1, "started");
  expect(b.notifySpeechEvent).toHaveBeenNthCalledWith(2, "finished");
  unbind.forEach((cleanup) => cleanup());
  routeAvatarSpeechEvent("B", "started");
  expect(b.notifySpeechEvent).toHaveBeenCalledTimes(2);
});

it("routes by the queued voice's character and only actual mouth capability", () => {
  const a = { capabilities: { mouth: true }, setMouthOpen: vi.fn() } as unknown as AvatarSession<unknown, unknown>;
  const b = { capabilities: { mouth: false }, setMouthOpen: vi.fn() } as unknown as AvatarSession<unknown, unknown>;
  const unbindA = bindAvatarVoice("A", a);
  const unbindB = bindAvatarVoice("B", b);
  routeAvatarVoice("B", 1);
  expect(a.setMouthOpen).not.toHaveBeenCalled();
  expect(b.setMouthOpen).not.toHaveBeenCalled();
  routeAvatarVoice("A", 0.6);
  expect(a.setMouthOpen).toHaveBeenLastCalledWith(0.6);
  unbindA();
  expect(a.setMouthOpen).toHaveBeenLastCalledWith(0);
  routeAvatarVoice("A", 1);
  expect(a.setMouthOpen).toHaveBeenLastCalledWith(0);
  unbindB();
});

it("starts routing when a loaded model's saved state selects a mouth morph", () => {
  const capability = { mouth: false };
  const session = { capabilities: capability, setMouthOpen: vi.fn() } as unknown as AvatarSession<unknown, unknown>;
  const unbind = bindAvatarVoice("custom-pmx", session);
  routeAvatarVoice("custom-pmx", 0.5);
  expect(session.setMouthOpen).not.toHaveBeenCalled();
  capability.mouth = true;
  routeAvatarVoice("custom-pmx", 0.8);
  expect(session.setMouthOpen).toHaveBeenLastCalledWith(0.8);
  unbind();
});

it("routes speech overlays without mouth bindings and stops every bound instance on unbind", () => {
  const sessions = [false, true].map((mouth) => ({
    capabilities: { mouth },
    setMouthOpen: vi.fn(),
    setSpeechLevel: vi.fn(),
  }));
  const unbind = sessions.map((session) =>
    bindAvatarVoice("head-only", session as unknown as AvatarSession<unknown, unknown>),
  );
  routeAvatarVoice("another-character", 1);
  expect(sessions[0].setSpeechLevel).not.toHaveBeenCalled();
  routeAvatarVoice("head-only", 0.8);
  for (const session of sessions) expect(session.setSpeechLevel).toHaveBeenLastCalledWith(0.8);
  expect(sessions[0].setMouthOpen).not.toHaveBeenCalled();
  expect(sessions[1].setMouthOpen).toHaveBeenLastCalledWith(0.8);
  unbind.forEach((cleanup) => cleanup());
  routeAvatarVoice("head-only", 1);
  for (const session of sessions) expect(session.setSpeechLevel).toHaveBeenLastCalledWith(0);
});

it("routes multi-vowel visemes only to mouth-capable sessions and resets on zero, finish, and unbind", () => {
  const capable = {
    capabilities: { mouth: true },
    setMouthOpen: vi.fn(),
    setMouthVisemes: vi.fn(),
  } as unknown as AvatarSession<unknown, unknown>;
  const mute = {
    capabilities: { mouth: false },
    setMouthOpen: vi.fn(),
    setMouthVisemes: vi.fn(),
  } as unknown as AvatarSession<unknown, unknown>;
  const offCapable = bindAvatarVoice("V", capable);
  const offMute = bindAvatarVoice("V", mute);
  const sample = { aa: 0.2, ih: 0.6, ou: 0, ee: 0, oh: 0 };
  routeAvatarMouthVisemes("V", sample);
  expect(capable.setMouthVisemes).toHaveBeenLastCalledWith(sample);
  expect(mute.setMouthVisemes).not.toHaveBeenCalled();
  routeAvatarVoice("V", 0);
  expect(capable.setMouthVisemes).toHaveBeenLastCalledWith(NEUTRAL_MOUTH_VISEMES);
  routeAvatarMouthVisemes("V", sample);
  routeAvatarSpeechEvent("V", "finished");
  expect(capable.setMouthVisemes).toHaveBeenLastCalledWith(NEUTRAL_MOUTH_VISEMES);
  routeAvatarMouthVisemes("V", sample);
  offCapable();
  expect(capable.setMouthVisemes).toHaveBeenLastCalledWith(NEUTRAL_MOUTH_VISEMES);
  offMute();
});

it("still delivers neutral viseme resets when mouth capability is temporarily disabled", () => {
  const capability = { mouth: true };
  const session = {
    capabilities: capability,
    setMouthOpen: vi.fn(),
    setMouthVisemes: vi.fn(),
  } as unknown as AvatarSession<unknown, unknown>;
  const unbind = bindAvatarVoice("toggle-mouth", session);
  const sample = { aa: 0.5, ih: 0.3, ou: 0, ee: 0, oh: 0 };

  routeAvatarMouthVisemes("toggle-mouth", sample);
  expect(session.setMouthVisemes).toHaveBeenLastCalledWith(sample);

  // Saved state drops mouth binding while session stays bound; active visemes are blocked, resets still land.
  capability.mouth = false;
  (session.setMouthVisemes as ReturnType<typeof vi.fn>).mockClear();
  routeAvatarMouthVisemes("toggle-mouth", sample);
  expect(session.setMouthVisemes).not.toHaveBeenCalled();

  routeAvatarMouthVisemes("toggle-mouth", NEUTRAL_MOUTH_VISEMES);
  expect(session.setMouthVisemes).toHaveBeenLastCalledWith(NEUTRAL_MOUTH_VISEMES);

  (session.setMouthVisemes as ReturnType<typeof vi.fn>).mockClear();
  routeAvatarVoice("toggle-mouth", 0);
  expect(session.setMouthVisemes).toHaveBeenLastCalledWith(NEUTRAL_MOUTH_VISEMES);

  (session.setMouthVisemes as ReturnType<typeof vi.fn>).mockClear();
  routeAvatarSpeechEvent("toggle-mouth", "finished");
  expect(session.setMouthVisemes).toHaveBeenLastCalledWith(NEUTRAL_MOUTH_VISEMES);

  (session.setMouthVisemes as ReturnType<typeof vi.fn>).mockClear();
  unbind();
  expect(session.setMouthVisemes).toHaveBeenLastCalledWith(NEUTRAL_MOUTH_VISEMES);
});
