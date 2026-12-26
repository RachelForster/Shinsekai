import { useCallback, useRef, useState } from "react";

import { uploadImAttachments } from "../../../entities/im/repository";
import type { TranslateFn } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import type { ImAttachment } from "../../../shared/platform/types";
import type { ToastPayload } from "../../../shared/ui";

export function useImAttachmentDraft({
  hasActiveThread,
  showToast,
  t,
}: {
  hasActiveThread: boolean;
  showToast: (payload: ToastPayload) => void;
  t: TranslateFn;
}) {
  const [attachments, setAttachments] = useState<ImAttachment[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const pickAttachments = useCallback((kind: "image" | "file") => {
    const input = kind === "image" ? imageInputRef.current : fileInputRef.current;
    if (input) {
      input.click();
    }
  }, []);

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!files.length || !hasActiveThread) return;
      setUploadingFiles(true);
      try {
        const uploaded = await uploadImAttachments(files);
        setAttachments((current) => {
          const existing = new Set(current.map((item) => `${item.kind}:${item.path}`));
          const additions = uploaded.filter((item) => !existing.has(`${item.kind}:${item.path}`));
          return [...current, ...additions];
        });
      } catch (error) {
        showToast({
          kind: "error",
          message: formatPlatformError(error, t),
          title: t("common.operationFailed"),
        });
      } finally {
        setUploadingFiles(false);
      }
    },
    [hasActiveThread, showToast, t],
  );

  const onPickedFiles = useCallback(
    (input: HTMLInputElement) => {
      const files = Array.from(input.files ?? []);
      input.value = "";
      if (files.length > 0) {
        void uploadFiles(files);
      }
    },
    [uploadFiles],
  );

  const removeAttachment = useCallback((target: ImAttachment) => {
    setAttachments((current) => current.filter((item) => item.kind !== target.kind || item.path !== target.path));
  }, []);

  return {
    attachments,
    fileInputRef,
    imageInputRef,
    onPickedFiles,
    pickAttachments,
    removeAttachment,
    setAttachments,
    uploadFiles,
    uploadingFiles,
  };
}
