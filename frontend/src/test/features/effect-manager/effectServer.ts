import type { Mock } from "vitest";

import type { Effect } from "../../../entities/config/types";
import { numberedTags, tagContents } from "../../../shared/assets/assetText";
import { serve } from "../background-manager/heldCalls";

const operations = [
  "deleteEffect",
  "deleteEffectAmbient",
  "deleteEffectAudio",
  "deleteEffectImage",
  "importEffects",
  "listEffects",
  "saveEffect",
  "saveEffectAudioTags",
  "saveEffectImageTags",
  "uploadEffectAmbient",
  "uploadEffectAudio",
  "uploadEffectImages",
] as const;

export type EffectRepositoryMocks = Record<(typeof operations)[number], Mock>;

export function effectScheme(name: string, pictures: string[], sounds: string[], ambience: string[] = []): Effect {
  const files = (kind: string, rows: string[]) => rows.map((_, index) => `D:/${name}-${kind}-${index + 1}`);
  return {
    ambient_audio_list: ambience.map(() => ""),
    ambient_layers: ambience.map(() => "back"),
    ambient_list: files("ambience", ambience),
    ambient_tags: numberedTags("环境", ambience),
    audio_list: files("sound", sounds),
    audio_tags: numberedTags("特效", sounds),
    color: "#123456",
    id: `id-${name}`,
    image_audio_list: pictures.map(() => ""),
    image_list: files("picture", pictures),
    image_tags: numberedTags("图片", pictures),
    name,
    prompt_text: "",
  };
}

const kinds = {
  ambient: { list: "ambient_list", prefix: "环境", tags: "ambient_tags" },
  audio: { list: "audio_list", prefix: "特效", tags: "audio_tags" },
  image: { list: "image_list", prefix: "图片", tags: "image_tags" },
} as const;

export const effectRows = (effect: Effect, kind: keyof typeof kinds) =>
  tagContents(effect[kinds[kind].tags], effect[kinds[kind].list].length, true);

/** Stands in for the computer: it keeps the schemes and changes them as the real one does. */
export function startEffectServer(repository: EffectRepositoryMocks, schemes: Effect[]) {
  let stored = structuredClone(schemes);
  const find = (name: string) => {
    const scheme = stored.find((item) => item.name === name);
    if (!scheme) {
      throw new Error(`effect not found: ${name}`);
    }
    return scheme;
  };
  const change = (name: string, changes: Partial<Effect>) => Object.assign(find(name), changes);
  /** The tags that are sent along take the place of the stored ones. */
  const upload = (kind: keyof typeof kinds, name: string, paths: string[], sentTags: string) => {
    const { list, prefix, tags } = kinds[kind];
    const scheme = find(name);
    const rows = tagContents(sentTags || scheme[tags], scheme[list].length, true);
    return change(name, {
      [list]: [...scheme[list], ...paths],
      [tags]: numberedTags(prefix, [...rows, ...paths.map(() => "")]),
    });
  };
  const remove = (kind: keyof typeof kinds) => (name: string, index: number) => {
    const { list, prefix, tags } = kinds[kind];
    const scheme = find(name);
    const isKept = (_: string, row: number) => row !== index;
    return change(name, {
      [list]: scheme[list].filter(isKept),
      [tags]: numberedTags(prefix, effectRows(scheme, kind).filter(isKept)),
    });
  };

  const hold = {
    delete: serve(repository.deleteEffect, (name: string) => {
      find(name);
      stored = stored.filter((item) => item.name !== name);
    }),
    deleteAmbient: serve(repository.deleteEffectAmbient, remove("ambient")),
    deleteAudio: serve(repository.deleteEffectAudio, remove("audio")),
    deleteImage: serve(repository.deleteEffectImage, remove("image")),
    import: serve(repository.importEffects, (paths: string[]) => {
      const imported = paths.map((path) => ({
        ...structuredClone(schemes[0] ?? effectScheme(path, [], [])),
        id: `id-${path}`,
        name: path,
      }));
      stored = [...stored, ...imported];
      return imported;
    }),
    list: serve(repository.listEffects, () => stored),
    /** Only moves the files of a scheme, along with its name. The id counts more than the name. */
    save: serve(repository.saveEffect, (scheme: Effect, originalName?: string) => {
      const former =
        stored.find((item) => item.id && item.id === scheme.id) ??
        stored.find((item) => item.name === (originalName ?? scheme.name));
      if (former) {
        const moved = (paths: string[]) =>
          former.name === scheme.name ? paths : paths.map((path) => path.replace("D:/", `D:/${scheme.name}/`));
        return Object.assign(former, {
          ...scheme,
          ambient_list: moved(former.ambient_list),
          audio_list: moved(former.audio_list),
          id: former.id,
          image_list: moved(former.image_list),
        });
      }
      const created = { ...scheme, id: `id-${scheme.name}` };
      stored.push(created);
      return created;
    }),
    saveAudioTags: serve(repository.saveEffectAudioTags, ({ audioTags, name }: { audioTags: string; name: string }) =>
      change(name, { audio_tags: audioTags }),
    ),
    saveImageTags: serve(repository.saveEffectImageTags, ({ imageTags, name }: { imageTags: string; name: string }) =>
      change(name, { image_tags: imageTags }),
    ),
    uploadAmbient: serve(
      repository.uploadEffectAmbient,
      ({ ambientTags, name, paths }: { ambientTags: string; name: string; paths: string[] }) =>
        upload("ambient", name, paths, ambientTags),
    ),
    uploadAudio: serve(
      repository.uploadEffectAudio,
      ({ audioTags, name, paths }: { audioTags: string; name: string; paths: string[] }) =>
        upload("audio", name, paths, audioTags),
    ),
    uploadImages: serve(
      repository.uploadEffectImages,
      ({ imageTags, name, paths }: { imageTags: string; name: string; paths: string[] }) =>
        upload("image", name, paths, imageTags),
    ),
  };

  return { change, find, hold, names: () => stored.map((item) => item.name) };
}
