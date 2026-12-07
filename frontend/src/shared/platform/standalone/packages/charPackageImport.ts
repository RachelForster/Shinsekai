import { translateRuntimeMessage } from "../../../i18n/runtimeLanguage";
import { SELF_PERSONA_NAME, SELF_PERSONA_SPRITE_PREFIX } from "../../../playerCharacterOptions";
import type { ImportedCharacter } from "../../slices/characterImportTypes";
import type { Character, Sprite, SpriteTransition, VoiceReference } from "../../slices/characterTypes";
import { PlatformRequestError } from "../../errors";
import { normalizeImportedVoiceTag } from "../../slices/voiceReferenceTags";
import { guessMimeTypeFromPath, putVfsBlob } from "../storage/vfsBlobRegistry";
import { importCharacterCard, importCharacterCardFromZipEntries, isPngBytes } from "./characterCardImport";
import {
  DEFAULT_CHARACTER_COLOR,
  baseName,
  extractArchiveRelativePath,
  findEntryByBasenameUnderPrefix,
  findEntryBytes,
  joinPosix,
  normalizeRelationGraph,
  normalizeSafePackageRelPath,
  passthroughCharacterFields,
  resolveArchiveMediaEntry,
  resolveNameConflict,
  resolvePrefixConflict,
  storeMouthSyncBundle,
  textDecoder,
  toBytes,
} from "./charPackageAssets";
import { parseYaml } from "./characterYamlCodec";
import { unzipEntries } from "./zipCodec";

export async function importCharPackage(
  source: File | Blob | ArrayBuffer | Uint8Array,
  existingCharacters: Character[],
): Promise<ImportedCharacter[]> {
  const filename = typeof File !== "undefined" && source instanceof File ? source.name : "package";
  const lower = filename.toLowerCase();
  const bytes = await toBytes(source);
  if (lower.endsWith(".png") || lower.endsWith(".apng") || isPngBytes(bytes)) {
    return importCharacterCard(bytes, existingCharacters, filename);
  }
  if (lower.endsWith(".charx")) {
    return importCharacterCard(bytes, existingCharacters, filename);
  }
  if (lower.endsWith(".json")) {
    return importCharacterCard(bytes, existingCharacters, filename);
  }
  const headText = textDecoder
    .decode(bytes.subarray(0, 64))
    .replace(/^\uFEFF/, "")
    .trimStart();
  if (headText.startsWith("{")) {
    return importCharacterCard(bytes, existingCharacters, filename);
  }

  let entries: Map<string, Uint8Array>;
  try {
    entries = await unzipEntries(bytes);
  } catch (err) {
    if (!lower.endsWith(".char") && !lower.endsWith(".cha") && !lower.endsWith(".zip")) {
      throw new PlatformRequestError(
        `Unsupported character file format: ${filename}`,
        400,
        "character_card_unsupported_format",
        { filename },
      );
    }
    throw err;
  }

  const yamlEntry =
    findEntryBytes(entries, ["character.yaml", "characters.yaml", "character.yml"]) ??
    findEntryBytes(entries, ["character.json"]);
  if (!yamlEntry) {
    if (findEntryBytes(entries, ["card.json"])) {
      return importCharacterCardFromZipEntries(entries, existingCharacters, filename);
    }
    throw new Error(translateRuntimeMessage("plat.standalone.charYamlMissing"));
  }

  const parsed = parseYaml(textDecoder.decode(yamlEntry.bytes));
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { characters?: unknown[] }).characters)
      ? (parsed as { characters: unknown[] }).characters
      : parsed && typeof parsed === "object"
        ? [parsed]
        : [];

  if (!rawList.length || !rawList.every((item) => item && typeof item === "object")) {
    throw new Error(translateRuntimeMessage("plat.standalone.charYamlInvalid"));
  }

  const existingNames = new Set<string>([SELF_PERSONA_NAME, ...existingCharacters.map((c) => c.name)]);
  const existingPrefixes = new Set<string>([
    SELF_PERSONA_SPRITE_PREFIX,
    "user_self",
    ...existingCharacters.map((c) => c.sprite_prefix),
  ]);

  const imported: Character[] = [];

  for (const rawItem of rawList) {
    const raw = rawItem as Record<string, unknown>;
    const defaultNewCharName = translateRuntimeMessage("plat.standalone.newCharDefault");
    const originalName = String(raw.name ?? defaultNewCharName).trim() || defaultNewCharName;
    const originalPrefix = String(raw.sprite_prefix ?? originalName).trim() || "char";

    const newName = resolveNameConflict(originalName, existingNames);
    const newPrefix = resolvePrefixConflict(originalPrefix, existingPrefixes);
    existingNames.add(newName);
    existingPrefixes.add(newPrefix);

    const spritesRaw = Array.isArray(raw.sprites) ? raw.sprites : [];
    const nextSprites: Sprite[] = [];
    const spriteRelPathToVfs = new Map<string, string>();
    const spriteBasenameToVfs = new Map<string, string | null>();

    for (const sItem of spritesRaw) {
      if (!sItem || typeof sItem !== "object") continue;
      const sObj = sItem as Record<string, unknown>;
      const origSpritePath = String(sObj.path ?? "").trim();
      let vfsSpritePath = "";

      if (origSpritePath) {
        const resolvedSprite = resolveArchiveMediaEntry(entries, "sprites", originalPrefix, origSpritePath);
        if (resolvedSprite) {
          vfsSpritePath = `vfs://characters/${newPrefix}/sprites/${resolvedSprite.relPath}`;
          await putVfsBlob(vfsSpritePath, resolvedSprite.bytes, {
            mimeType: guessMimeTypeFromPath(resolvedSprite.relPath),
            persist: true,
          });
          spriteRelPathToVfs.set(resolvedSprite.relPath.toLowerCase(), vfsSpritePath);
          const safeOrigRel = normalizeSafePackageRelPath(origSpritePath);
          if (safeOrigRel) {
            spriteRelPathToVfs.set(safeOrigRel.toLowerCase(), vfsSpritePath);
          }
          const rawNormalized = origSpritePath
            .replace(/\\/g, "/")
            .replace(/^(\.\/)+/, "")
            .toLowerCase();
          if (rawNormalized) {
            spriteRelPathToVfs.set(rawNormalized, vfsSpritePath);
          }
          const spriteBase = baseName(resolvedSprite.relPath || origSpritePath).toLowerCase();
          if (spriteBase) {
            const existing = spriteBasenameToVfs.get(spriteBase);
            if (existing === undefined) {
              spriteBasenameToVfs.set(spriteBase, vfsSpritePath);
            } else if (existing !== vfsSpritePath) {
              spriteBasenameToVfs.set(spriteBase, null);
            }
          }
        }
      }

      let vfsVoicePath = "";
      const origVoicePath = String(sObj.voice_path ?? "").trim();
      if (origVoicePath) {
        const resolvedVoice = resolveArchiveMediaEntry(entries, "speech", originalPrefix, origVoicePath, "sprites");
        if (resolvedVoice) {
          vfsVoicePath = `vfs://characters/${newPrefix}/speech/${resolvedVoice.relPath}`;
          await putVfsBlob(vfsVoicePath, resolvedVoice.bytes, {
            mimeType: guessMimeTypeFromPath(resolvedVoice.relPath, "audio/wav"),
            persist: true,
          });
        }
      }

      let vfsMouthPath: string | null = null;
      const origMouthSync = typeof sObj.mouth_sync === "string" ? sObj.mouth_sync.trim() : "";
      if (origMouthSync) {
        vfsMouthPath = await storeMouthSyncBundle(entries, originalPrefix, newPrefix, origMouthSync);
      }

      const crop =
        sObj.portrait_crop && typeof sObj.portrait_crop === "object"
          ? (sObj.portrait_crop as Sprite["portrait_crop"])
          : undefined;

      nextSprites.push({
        path: vfsSpritePath || origSpritePath,
        ...(typeof sObj.group === "string" && sObj.group ? { group: sObj.group } : {}),
        ...(vfsMouthPath ? { mouth_sync: vfsMouthPath } : {}),
        ...(crop !== undefined ? { portrait_crop: crop } : {}),
        ...(vfsVoicePath ? { voice_path: vfsVoicePath } : {}),
        ...(typeof sObj.voice_text === "string" ? { voice_text: sObj.voice_text } : {}),
        ...(typeof sObj.voice_type === "string" ? { voice_type: sObj.voice_type as Sprite["voice_type"] } : {}),
      });
    }

    // Store sprite transitions
    const resolveTransitionEndpoint = (rawEndpoint: unknown): string => {
      const rawText = String(rawEndpoint ?? "").trim();
      if (!rawText) return "";
      const safeRel = normalizeSafePackageRelPath(rawText);
      if (safeRel) {
        const bySafeRel = spriteRelPathToVfs.get(safeRel.toLowerCase());
        if (bySafeRel) return bySafeRel;
      }
      const normalizedRaw = rawText
        .replace(/\\/g, "/")
        .replace(/^(\.\/)+/, "")
        .toLowerCase();
      const byRaw = spriteRelPathToVfs.get(normalizedRaw);
      if (byRaw) return byRaw;
      const byBase = spriteBasenameToVfs.get(baseName(rawText).toLowerCase());
      if (byBase) return byBase;
      return rawText;
    };

    const nextTransitions: SpriteTransition[] = [];
    const transitionsRaw = Array.isArray(raw.sprite_transitions) ? raw.sprite_transitions : [];
    for (const trItem of transitionsRaw) {
      if (!trItem || typeof trItem !== "object") continue;
      const tr = trItem as Record<string, unknown>;
      const relClip = String(tr.path ?? "").trim();
      if (!relClip) continue;
      const clipName = baseName(relClip);
      const safeClipRel = normalizeSafePackageRelPath(relClip);
      const foundClip =
        findEntryBytes(entries, [
          joinPosix("sprites", originalPrefix, relClip),
          joinPosix("sprites", originalPrefix, "transitions", clipName),
          relClip,
        ]) ?? findEntryByBasenameUnderPrefix(entries, "sprites", clipName);
      if (!foundClip) continue;

      const clipSubPath =
        extractArchiveRelativePath(foundClip.path, joinPosix("sprites", originalPrefix, "transitions")) ??
        (safeClipRel && safeClipRel.toLowerCase().startsWith("transitions/")
          ? safeClipRel.slice("transitions/".length)
          : null) ??
        clipName;
      const vfsClipPath = `vfs://characters/${newPrefix}/transitions/${clipSubPath}`;
      await putVfsBlob(vfsClipPath, foundClip.bytes, {
        mimeType: guessMimeTypeFromPath(clipSubPath, "video/webm"),
        persist: true,
      });

      nextTransitions.push({
        frame_count: typeof tr.frame_count === "number" ? tr.frame_count : undefined,
        h3_resolution:
          typeof tr.h3_resolution === "string" ? (tr.h3_resolution as SpriteTransition["h3_resolution"]) : undefined,
        from_path: resolveTransitionEndpoint(tr.from_path),
        to_path: resolveTransitionEndpoint(tr.to_path),
        path: vfsClipPath,
        from_fingerprint: String(tr.from_fingerprint ?? ""),
        to_fingerprint: String(tr.to_fingerprint ?? ""),
      });
    }

    // Reference audio for cloud zero-shot TTS cloning
    let vfsReferAudio = "";
    const origReferAudio = typeof raw.refer_audio_path === "string" ? raw.refer_audio_path.trim() : "";
    if (origReferAudio) {
      const refName = baseName(origReferAudio);
      const foundRef =
        findEntryBytes(entries, [
          origReferAudio.replace(/\\/g, "/"),
          joinPosix("models", refName),
          joinPosix("speech", originalPrefix, refName),
        ]) ?? findEntryByBasenameUnderPrefix(entries, "models", refName);
      if (foundRef) {
        vfsReferAudio = `vfs://characters/${newPrefix}/models/${refName}`;
        await putVfsBlob(vfsReferAudio, foundRef.bytes, {
          mimeType: guessMimeTypeFromPath(refName, "audio/wav"),
          persist: true,
        });
      }
    }

    const nextVoiceReferences: VoiceReference[] = [];
    const seenVoiceIds = new Set<string>();
    const seenVoiceTags = new Set<string>();
    const voiceRefsRaw = Array.isArray(raw.voice_references) ? raw.voice_references : [];
    for (const vrItem of voiceRefsRaw) {
      if (!vrItem || typeof vrItem !== "object") continue;
      const vr = vrItem as Record<string, unknown>;
      const origVoiceRefPath = String(vr.path ?? "").trim();
      if (!origVoiceRefPath) continue;
      const refFileName = baseName(origVoiceRefPath);
      const foundVoiceRef =
        findEntryBytes(entries, [
          joinPosix("speech", originalPrefix, "voice_refs", refFileName),
          joinPosix("speech", originalPrefix, origVoiceRefPath.replace(/\\/g, "/")),
          origVoiceRefPath.replace(/\\/g, "/"),
        ]) ?? findEntryByBasenameUnderPrefix(entries, "speech", refFileName);
      if (!foundVoiceRef) continue;

      const vfsVoiceRefPath = `vfs://characters/${newPrefix}/speech/voice_refs/${refFileName}`;
      await putVfsBlob(vfsVoiceRefPath, foundVoiceRef.bytes, {
        mimeType: guessMimeTypeFromPath(refFileName, "audio/wav"),
        persist: true,
      });
      const rawId = String(vr.id ?? "").trim();
      let resolvedId = rawId && !seenVoiceIds.has(rawId) ? rawId : "";
      if (!resolvedId) {
        let counter = nextVoiceReferences.length + 1;
        do {
          resolvedId = `${newPrefix}_${counter}`;
          counter += 1;
        } while (seenVoiceIds.has(resolvedId));
      }
      seenVoiceIds.add(resolvedId);
      const resolvedTag = normalizeImportedVoiceTag(String(vr.trigger_tag ?? ""), seenVoiceTags);
      if (resolvedTag) seenVoiceTags.add(resolvedTag);

      nextVoiceReferences.push({
        id: resolvedId,
        path: vfsVoiceRefPath,
        emotion: String(vr.emotion ?? "").trim(),
        trigger_tag: resolvedTag,
        text: String(vr.text ?? "").trim(),
        lang: String(vr.lang ?? "")
          .trim()
          .toLowerCase(),
        duration_seconds: typeof vr.duration_seconds === "number" ? vr.duration_seconds : null,
        detected_emotion: String(vr.detected_emotion ?? "").trim(),
      });
    }

    const character: Character = {
      ...(passthroughCharacterFields(raw) as Partial<Character>),
      name: newName,
      color: String(raw.color ?? DEFAULT_CHARACTER_COLOR).trim() || DEFAULT_CHARACTER_COLOR,
      sprite_prefix: newPrefix,
      portrait_sprite_index: typeof raw.portrait_sprite_index === "number" ? raw.portrait_sprite_index : 0,
      sprites: nextSprites,
      sprite_scale: typeof raw.sprite_scale === "number" ? raw.sprite_scale : 1,
      emotion_tags: String(raw.emotion_tags ?? ""),
      avatar_type: String(raw.avatar_type ?? "static") || "static",
      avatars: (raw.avatars && typeof raw.avatars === "object" ? raw.avatars : {}) as Character["avatars"],
      character_brief: String(raw.character_brief ?? ""),
      character_setting: String(raw.character_setting ?? ""),
      relation_graph: normalizeRelationGraph(raw.relation_graph, originalName, newName),
      sprite_groups: Array.isArray(raw.sprite_groups) ? raw.sprite_groups.map((g) => String(g)) : [],
      default_sprite_group: typeof raw.default_sprite_group === "string" ? raw.default_sprite_group : "",
      fallback_to_default_group:
        raw.fallback_to_default_group !== undefined ? Boolean(raw.fallback_to_default_group) : true,
      ...(raw.portrait_crop && typeof raw.portrait_crop === "object"
        ? { portrait_crop: raw.portrait_crop as Character["portrait_crop"] }
        : {}),
      ...(nextTransitions.length ? { sprite_transitions: nextTransitions } : {}),
      gpt_model_path: "",
      sovits_model_path: "",
      refer_audio_path: vfsReferAudio,
      prompt_text: String(raw.prompt_text ?? ""),
      prompt_lang: String(raw.prompt_lang ?? ""),
      voice_references: nextVoiceReferences,
      speech_speed: typeof raw.speech_speed === "number" ? raw.speech_speed : 1,
      speech_volume: typeof raw.speech_volume === "number" ? raw.speech_volume : 1,
      pronunciation_map:
        raw.pronunciation_map && typeof raw.pronunciation_map === "object"
          ? (raw.pronunciation_map as Record<string, string>)
          : {},
    };

    imported.push(character);
  }

  return imported;
}
