import { describe, expect, it } from "vitest";

import { createBrowserPreviewPlatform } from "../../../../shared/platform/browserPreviewPlatform";

describe("adding files to a background in the preview", () => {
  // The tags of a picture that is there already: as old data has it, and as it can be typed in the dialog.
  it.each(["室内、夜晚", "场景 1：室内、夜晚"])(
    "keeps the tag %s, which does not end with a line break",
    async (bgTags) => {
      const { backgrounds } = createBrowserPreviewPlatform();
      const [{ name }] = await backgrounds.list();
      const saved = await backgrounds.uploadImages({ bgTags, name, paths: ["/tmp/day.png", "/tmp/night.png"] });
      expect(saved.bg_tags).toBe("场景 1：室内、夜晚\n场景 2：\n场景 3：\n");
    },
  );

  it("does the same for the tag of a track", async () => {
    const { backgrounds } = createBrowserPreviewPlatform();
    const [{ name }] = await backgrounds.list();
    const saved = await backgrounds.uploadBgm({ bgmTags: "音乐 1：安静", name, paths: ["/tmp/rain.ogg"] });
    expect(saved.bgm_tags).toBe("音乐 1：安静\n音乐 2：\n");
  });

  it("uses the tags it has when none are sent along", async () => {
    const { backgrounds } = createBrowserPreviewPlatform();
    const [{ name }] = await backgrounds.list();
    await backgrounds.saveBgmTags({ bgmTags: "音乐 1：安静", name });
    const saved = await backgrounds.uploadBgm({ bgmTags: "", name, paths: ["/tmp/rain.ogg"] });
    expect(saved.bgm_tags).toBe("音乐 1：安静\n音乐 2：\n");
  });
});
