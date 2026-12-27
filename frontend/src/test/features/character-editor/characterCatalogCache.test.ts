import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";

import { charactersQueryKey } from "../../../entities/character/repository";
import type { Character } from "../../../entities/config/types";
import { requestCharacterRow } from "../../../features/character-editor/characterCatalogCache";
import { characterRow, pendingReply } from "./characterPageServer";

const CROP = { x: 0.25, y: 0.25, zoom: 2 };

describe("the row that a reply about a character leaves in the list", () => {
  let client: QueryClient;
  const mika = characterRow("Mika");
  const list = (...rows: Character[]) => client.setQueryData(charactersQueryKey, rows);

  /** Asks for something, changes the list, and only then answers with `saved`. */
  async function answerAfter(key: string, change: () => void, saved: Character) {
    const reply = pendingReply<Character>();
    const row = requestCharacterRow(client, key, () => reply.promise);
    change();
    reply.resolve(saved);
    return row;
  }

  beforeEach(() => {
    client = new QueryClient();
    list(mika, characterRow("Rin"));
  });

  it("keeps what newer replies have brought in, and adds what the request changed", async () => {
    const [first, ...others] = mika.sprites;
    const newer = {
      ...mika,
      character_setting: "Typed since.",
      name: "Mikasa",
      sprites: [{ ...first, portrait_crop: CROP }, ...others],
    };
    const added = { path: "data/sprite/mika/3.png" };
    const row = await answerAfter("name:Mika", () => list(newer), {
      ...mika,
      default_sprite_group: "home",
      sprites: [...mika.sprites, added],
    });
    expect(row).toEqual({ ...newer, default_sprite_group: "home", sprites: [...newer.sprites, added] });
  });

  it("is the reply itself while nothing else has changed the character", async () => {
    const saved = { ...mika, default_sprite_group: "home" };
    expect(await answerAfter("id-mika", () => list(mika, characterRow("Sora")), saved)).toBe(saved);
  });

  it("is the reply itself for a character that is not listed", async () => {
    const saved = characterRow("Sora");
    expect(await answerAfter("name:Sora", () => list(mika), saved)).toBe(saved);
  });
});
