import type { SpriteMouthManifest } from "../../../assets/spriteMouth";
import type { Character } from "../../slices/characterTypes";
import { getVfsBlobAsync, isVfsPath } from "../storage/vfsBlobRegistry";
import {
  DEFAULT_CHARACTER_COLOR,
  baseName,
  parentDir,
  passthroughCharacterFields,
  readAssetBytes,
  readBlobBytes,
  textDecoder,
  textEncoder,
  vfsRelativePathUnder,
} from "./charPackageAssets";
import { stringifyCharacterYaml } from "./characterYamlCodec";
import { zipEntries } from "./zipCodec";

export async function exportCharPackage(
  character: Character,
  options?: { triggerDownload?: boolean },
): Promise<{ filename: string; blob: Blob }> {
  const archiveEntries: Record<string, Uint8Array> = {};
  const prefix = character.sprite_prefix || "character";
  const exportedSprites: Array<Record<string, unknown>> = [];

  for (let i = 0; i < (character.sprites ?? []).length; i += 1) {
    const sprite = character.sprites[i];
    const spriteRel = vfsRelativePathUnder(sprite.path, "sprites") ?? (baseName(sprite.path) || `sprite_${i + 1}.png`);
    const spriteBytes = await readAssetBytes(sprite.path);
    if (spriteBytes) {
      archiveEntries[`sprites/${prefix}/${spriteRel}`] = spriteBytes;
    }

    let voiceRel = "";
    if (sprite.voice_path) {
      voiceRel =
        vfsRelativePathUnder(sprite.voice_path, "speech") ?? (baseName(sprite.voice_path) || `voice_${i + 1}.wav`);
      const voiceBytes = await readAssetBytes(sprite.voice_path);
      if (voiceBytes) {
        archiveEntries[`speech/${prefix}/${voiceRel}`] = voiceBytes;
      }
    }

    let mouthRel = "";
    if (sprite.mouth_sync && isVfsPath(sprite.mouth_sync)) {
      const portableBlob = await getVfsBlobAsync(`${sprite.mouth_sync}.portable.json`);
      const activeBlob = portableBlob ?? (await getVfsBlobAsync(sprite.mouth_sync));
      if (activeBlob) {
        const mouthFolder = `mouth-sync/sprite_${i + 1}`;
        mouthRel = `${mouthFolder}/manifest.json`;
        const manifestBytes = await readBlobBytes(activeBlob);
        archiveEntries[`sprites/${prefix}/${mouthRel}`] = manifestBytes;

        try {
          const parsedManifest = JSON.parse(textDecoder.decode(manifestBytes)) as SpriteMouthManifest;
          const vfsManifestDir = parentDir(sprite.mouth_sync);
          for (const pose of ["closed", "half", "open"] as const) {
            const relImg = parsedManifest.mouths?.[pose];
            if (!relImg || relImg.startsWith("blob:")) continue;
            const pngBytes = await readAssetBytes(`${vfsManifestDir}/${relImg}`);
            if (pngBytes) {
              archiveEntries[`sprites/${prefix}/${mouthFolder}/${relImg}`] = pngBytes;
            }
          }
        } catch {
          // Ignore malformed mouth manifest during export
        }
      }
    }

    const spriteObj: Record<string, unknown> = {
      path: spriteRel,
    };
    if (sprite.group) spriteObj.group = sprite.group;
    if (sprite.portrait_crop !== undefined) spriteObj.portrait_crop = sprite.portrait_crop;
    if (voiceRel) spriteObj.voice_path = voiceRel;
    if (sprite.voice_text) spriteObj.voice_text = sprite.voice_text;
    if (sprite.voice_type) spriteObj.voice_type = sprite.voice_type;
    if (mouthRel) spriteObj.mouth_sync = mouthRel;
    exportedSprites.push(spriteObj);
  }

  const exportedTransitions: Array<Record<string, unknown>> = [];
  for (let i = 0; i < (character.sprite_transitions ?? []).length; i += 1) {
    const tr = character.sprite_transitions![i];
    const clipRel = vfsRelativePathUnder(tr.path, "transitions") ?? (baseName(tr.path) || `transition_${i + 1}.webm`);
    const clipBytes = await readAssetBytes(tr.path);
    if (!clipBytes) continue;
    archiveEntries[`sprites/${prefix}/transitions/${clipRel}`] = clipBytes;
    exportedTransitions.push({
      ...(tr.frame_count !== undefined ? { frame_count: tr.frame_count } : {}),
      ...(tr.h3_resolution ? { h3_resolution: tr.h3_resolution } : {}),
      from_path: vfsRelativePathUnder(tr.from_path, "sprites") ?? baseName(tr.from_path),
      to_path: vfsRelativePathUnder(tr.to_path, "sprites") ?? baseName(tr.to_path),
      path: `transitions/${clipRel}`,
      from_fingerprint: tr.from_fingerprint,
      to_fingerprint: tr.to_fingerprint,
    });
  }

  let exportedReferAudio: string | null = null;
  if (character.refer_audio_path) {
    const refName = baseName(character.refer_audio_path) || "refer_audio.wav";
    const refBytes = await readAssetBytes(character.refer_audio_path);
    if (refBytes) {
      exportedReferAudio = `models/${refName}`;
      archiveEntries[exportedReferAudio] = refBytes;
    }
  }

  const exportedVoiceRefs: Array<Record<string, unknown>> = [];
  for (let i = 0; i < (character.voice_references ?? []).length; i += 1) {
    const vr = character.voice_references![i];
    const refFileName = baseName(vr.path) || `voice_ref_${i + 1}.wav`;
    const refBytes = await readAssetBytes(vr.path);
    if (!refBytes) continue;
    archiveEntries[`speech/${prefix}/voice_refs/${refFileName}`] = refBytes;
    exportedVoiceRefs.push({
      id: vr.id,
      path: `voice_refs/${refFileName}`,
      emotion: vr.emotion ?? "",
      trigger_tag: vr.trigger_tag ?? "",
      text: vr.text ?? "",
      lang: vr.lang ?? "",
      ...(vr.duration_seconds !== undefined ? { duration_seconds: vr.duration_seconds } : {}),
      ...(vr.detected_emotion ? { detected_emotion: vr.detected_emotion } : {}),
    });
  }

  const yamlObj: Record<string, unknown> = {
    ...passthroughCharacterFields(character as unknown as Record<string, unknown>),
    name: character.name,
    color: character.color || DEFAULT_CHARACTER_COLOR,
    sprite_prefix: prefix,
    prompt_text: character.prompt_text ?? "",
    prompt_lang: character.prompt_lang ?? "",
    voice_references: exportedVoiceRefs,
    sprite_scale: character.sprite_scale ?? 1,
    portrait_sprite_index: character.portrait_sprite_index ?? 0,
    portrait_crop: character.portrait_crop ?? null,
    sprites: exportedSprites,
    emotion_tags: character.emotion_tags ?? "",
    sprite_groups: character.sprite_groups ?? [],
    default_sprite_group: character.default_sprite_group ?? "",
    fallback_to_default_group: character.fallback_to_default_group ?? true,
    avatar_type: character.avatar_type || "static",
    avatars: {},
    sprite_transitions: exportedTransitions,
    character_brief: character.character_brief ?? "",
    relation_graph: character.relation_graph ?? { nodes: [], edges: [] },
    character_setting: character.character_setting ?? "",
    speech_speed: character.speech_speed ?? 1,
    speech_volume: character.speech_volume ?? 1,
    pronunciation_map: character.pronunciation_map ?? {},
    gpt_model_path: null,
    sovits_model_path: null,
    refer_audio_path: exportedReferAudio,
  };

  archiveEntries["character.yaml"] = textEncoder.encode(stringifyCharacterYaml([yamlObj]));
  archiveEntries["manifest.json"] = textEncoder.encode(
    JSON.stringify({ exportedAt: new Date().toISOString(), original_paths: {} }, null, 2),
  );

  const zipBytes = await zipEntries(archiveEntries);
  const safeCopy = new Uint8Array(zipBytes.byteLength);
  safeCopy.set(zipBytes);
  const blob = new Blob([safeCopy], { type: "application/zip" });
  const safeFileBase = character.name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "character";
  const filename = `${safeFileBase}.char`;

  if (options?.triggerDownload !== false && typeof document !== "undefined") {
    try {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke failure
        }
      }, 2000);
    } catch {
      // Non-DOM or blocked download fallback handled by caller
    }
  }

  return { filename, blob };
}
