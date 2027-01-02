import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

import { openMessagePicker, openReplayStage } from "./replayStage";

test.setTimeout(90_000);
test.use({ actionTimeout: 15_000 });

test.beforeEach(({ page }) => openReplayStage(page));

async function mockWindowCapture(page: Page, dismissFirst = false) {
  await page.evaluate((dismissFirst) => {
    const fixture = (window as any).REPLAY_CUJ;
    fixture.mixedTracks = [];
    const createDestination = AudioContext.prototype.createMediaStreamDestination;
    AudioContext.prototype.createMediaStreamDestination = function () {
      const destination = createDestination.call(this);
      fixture.mixedTracks.push(destination.stream.getAudioTracks()[0]);
      return destination;
    };
    let dismiss = dismissFirst;
    navigator.mediaDevices.getDisplayMedia = async (options) => {
      fixture.systemAudioRequested = options?.audio;
      if (dismiss) {
        dismiss = false;
        throw new DOMException("Dismissed", "NotAllowedError");
      }
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext("2d")!;
      const stream = canvas.captureStream(24);
      const track = stream.getVideoTracks()[0];
      fixture.captureTrack = track;
      fixture.captureFrames = 0;
      const frame = () => {
        fixture.captureFrames += 1;
        ctx.fillStyle = Math.floor(performance.now() / 100) % 2 ? "#ffffff" : "#0000ff";
        ctx.fillRect(0, 0, 64, 64);
        if (track.readyState === "live") requestAnimationFrame(frame);
      };
      frame();
      return stream;
    };
  }, dismissFirst);
}

test("records the stage mix even when the capture window supplies only video", async ({ page }) => {
  await mockWindowCapture(page, true);
  await page.evaluate(() => {
    const fixture = (window as any).REPLAY_CUJ;
    const tone = (hz: number) => {
      const sampleRate = 16_000;
      const length = sampleRate;
      const buffer = new ArrayBuffer(44 + length * 2);
      const wav = new DataView(buffer);
      wav.setUint32(0, 0x52494646); // RIFF
      wav.setUint32(4, buffer.byteLength - 8, true);
      wav.setUint32(8, 0x57415645); // WAVE
      wav.setUint32(12, 0x666d7420); // fmt
      wav.setUint32(16, 16, true);
      wav.setUint16(20, 1, true);
      wav.setUint16(22, 1, true);
      wav.setUint32(24, sampleRate, true);
      wav.setUint32(28, sampleRate * 2, true);
      wav.setUint16(32, 2, true);
      wav.setUint16(34, 16, true);
      wav.setUint32(36, 0x64617461); // data
      wav.setUint32(40, length * 2, true);
      for (let i = 0; i < length; i += 1) {
        wav.setInt16(44 + i * 2, 6000 * Math.sin((2 * Math.PI * hz * i) / sampleRate), true);
      }
      return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
    };
    fixture.recordingAudio = { bgm: tone(331), voice: tone(607), effect: tone(929) };
  });
  const history = await openMessagePicker(page);
  await history.getByRole("searchbox").fill("start mark");
  await history.getByRole("checkbox", { name: "选择第 18 条消息" }).click();
  await history.getByRole("button", { name: "生成视频", exact: true }).click();
  await expect(history.getByText("第 18–18 条，共 1 条")).toBeVisible();
  const record = history.getByRole("button", { name: "选择录制窗口", exact: true });
  await record.click();
  await expect(record).toBeEnabled();
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.started)).toBeNull();
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.mixedTracks[0].readyState)).toBe("ended");
  const pending = page.waitForEvent("download");
  await record.click();
  await expect(page.locator('.chat-stage[data-replay-recording="true"]')).toBeVisible();
  await expect(page.locator(".chat-replay-player")).toHaveCSS("opacity", "0");
  const video = await pending;
  expect(video.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
  expect((await readFile((await video.path())!)).byteLength).toBeGreaterThan(300);
  const preview = page.getByRole("dialog", { name: "视频已生成" });
  await expect(preview.locator("video")).toBeVisible();
  await expect(preview.locator("code")).toHaveText(video.suggestedFilename());
  const amplitudes = await preview.locator("video").evaluate(async (element: HTMLVideoElement) => {
    const bytes = await (await fetch(element.src)).arrayBuffer();
    const decoded = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes);
    const samples = decoded.getChannelData(0).slice(decoded.sampleRate / 4, decoded.sampleRate * 0.65);
    return [331, 607, 929].map((frequency) => {
      let real = 0;
      let imaginary = 0;
      for (let i = 0; i < samples.length; i += 1) {
        const angle = (2 * Math.PI * frequency * i) / decoded.sampleRate;
        real += samples[i] * Math.cos(angle);
        imaginary += samples[i] * Math.sin(angle);
      }
      return (2 * Math.hypot(real, imaginary)) / samples.length;
    });
  });
  amplitudes.forEach((amplitude) => expect(amplitude).toBeGreaterThan(0.02));
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.systemAudioRequested)).toBe(false);
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.captureTrack.readyState)).toBe("ended");
  expect(await page.evaluate(() => (window as any).REPLAY_CUJ.mixedTracks[1].readyState)).toBe("ended");
  await expect(page.locator('.chat-stage[data-replay-recording="true"]')).toHaveCount(0);
});

for (const stop of ["exiting replay", "ending screen sharing"]) {
  test(`saves the recorded portion when ${stop}`, async ({ page }) => {
    await mockWindowCapture(page);
    const history = await openMessagePicker(page);
    await history.getByRole("searchbox").fill("start mark");
    await history.getByRole("checkbox", { name: "选择第 18 条消息" }).click();
    await history.getByRole("searchbox").fill("end mark");
    await history.getByRole("button", { name: "选到此处", exact: true }).click();
    await history.getByRole("button", { name: "生成视频", exact: true }).click();
    await expect(history.getByText("第 18–22 条，共 5 条")).toBeVisible();
    await history.getByRole("button", { name: "选择录制窗口", exact: true }).click();
    await expect(page.locator('.chat-stage[data-replay-recording="true"]')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).REPLAY_CUJ.captureFrames)).toBeGreaterThan(18);

    const pending = page.waitForEvent("download");
    if (stop === "exiting replay") {
      await page.keyboard.press("Escape");
    } else {
      await page.evaluate(() => {
        const track: MediaStreamTrack = (window as any).REPLAY_CUJ.captureTrack;
        track.stop();
        track.dispatchEvent(new Event("ended"));
      });
    }

    const video = await pending;
    expect(video.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
    const preview = page.getByRole("dialog", { name: "视频已生成" });
    await expect(preview.locator("code")).toHaveText(video.suggestedFilename());
    await expect
      .poll(() => preview.locator("video").evaluate((element: HTMLVideoElement) => element.videoWidth))
      .toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).REPLAY_CUJ.mixedTracks[0].readyState)).toBe("ended");
    await expect(page.locator('.chat-stage[data-replay-recording="true"]')).toHaveCount(0);
    if (stop === "exiting replay") await expect(page.locator(".chat-replay-player")).toHaveCount(0);
  });
}
