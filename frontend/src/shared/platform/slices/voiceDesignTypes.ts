import type { Character } from "./characterTypes";

export type DesignSample = { id: string; audio: string; canBind: boolean; requiresCreation?: boolean };
export type DesignTarget = { name: string; session: string };
export type DesignClip = DesignTarget & { id: string };
export interface VoiceDesignOptions {
  providers: { id: string; ready: boolean; url: string; model?: string }[];
  canTrial: boolean;
}
export interface VoiceDesignPlatform {
  options(): Promise<VoiceDesignOptions>;
  polish(input: { provider: string; description: string }, signal: AbortSignal): Promise<{ description: string }>;
  checkSlot(input: { provider: string; speakerId: string }, signal: AbortSignal): Promise<{ remaining: number }>;
  generate(
    input: DesignTarget & {
      requestId: string;
      provider: string;
      description: string;
      text: string;
      lang: string;
      model?: string;
      speakerId?: string;
      remaining?: number;
      confirmed?: boolean;
    },
    signal: AbortSignal,
  ): Promise<{ samples: DesignSample[] }>;
  bind(
    input: DesignClip & { replace: boolean; create?: boolean },
  ): Promise<{ status: "create" } | { status: "confirm" } | { status: "bound"; active: boolean }>;
  save(
    input: DesignClip & { replace: boolean; hasDraft: boolean },
  ): Promise<{ status: "confirm" } | { status: "saved"; character: Character }>;
  discard(input: DesignTarget & { id?: string }): Promise<unknown>;
  trial(input: DesignClip & { text: string }, signal: AbortSignal): Promise<{ audio: string }>;
}
