import { agentApi } from "../../entities/agent/repository";
import type { FrontendLanguage, MessageKey, TranslateFn } from "../../shared/i18n";
import { createStandaloneTemplateTranslator } from "../../shared/platform/standalone/ai/standaloneTemplateLocales";

const TYPES = ["image/png", "image/jpeg", "image/webp"];
export const PICTURE_ACCEPT = TYPES.join(",");
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 64000;
/** The start of the file has to be what its type says. */
const PICTURE_DATA =
  /^(data:image\/png;base64,iVBORw0KGg|data:image\/jpeg;base64,\/9j\/|data:image\/webp;base64,UklGR.{6}XRUJQ)/;

/** Why a picture was not sent. Its key names a text for the user; a provider's own words stay out. */
export class PictureError extends Error {
  constructor(readonly key: Extract<MessageKey, `agent.image.${string}`>) {
    super(key);
  }
}

/** The one picture among the files as a data URL. */
export async function readPicture(files: FileList): Promise<string> {
  const file = files[0];
  if (files.length !== 1 || !TYPES.includes(file.type) || !file.size || file.size > MAX_BYTES)
    throw new PictureError("agent.image.invalid");
  const data = await new Promise<unknown>((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
  if (typeof data !== "string" || !PICTURE_DATA.test(data)) throw new PictureError("agent.image.invalid");
  return data;
}

/** A small preview to keep; the original never enters any history. Null if the browser cannot make one. */
export function makeThumbnail(image: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 240 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  } catch {
    return null;
  }
}

/** The message to send for a picture: the question, and in words what the vision model sees on it. */
export async function describePicture(
  { image, language, text }: { image: string; language: FrontendLanguage; text: string },
  t: TranslateFn,
): Promise<string> {
  const describe = agentApi().describeImage;
  if (!describe) throw new PictureError("agent.image.unavailable");
  let description: string;
  try {
    const prompt = createStandaloneTemplateTranslator(language)("agent_image_description");
    description = (await describe(image, prompt)).description.trim();
    if (!description) throw new Error();
  } catch {
    throw new PictureError("agent.image.failed");
  }
  const message = [
    text.trim() || t("agent.image.question"),
    t("agent.image.context"),
    JSON.stringify(description),
  ].join("\n\n");
  if (message.length > MAX_MESSAGE_LENGTH) throw new PictureError("agent.image.long");
  return message;
}
