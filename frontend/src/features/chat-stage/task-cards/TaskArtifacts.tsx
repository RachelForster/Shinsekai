import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { FileText } from "lucide-react";

import { agentApi } from "../../../entities/agent/repository";
import { MessageText } from "../../../entities/agent/ui/MessageText";
import { useI18n } from "../../../shared/i18n";
import type { AgentArtifact } from "../../../shared/platform/agentTypes";
import { formatPlatformError } from "../../../shared/platform/errors";
import { Dialog } from "../../../shared/ui";

/** What a task wrote down for the user, to be opened and read. */
export function TaskArtifacts({ artifacts }: { artifacts: readonly AgentArtifact[] }) {
  const { t } = useI18n();
  const [shown, setShown] = useState<{ text: string; title: string } | null>(null);
  const read = useMutation({
    mutationFn: (artifact: AgentArtifact) => agentApi().readArtifact(artifact.artifactId, artifact.revision),
    onSuccess: ({ artifact, text }) => setShown({ text: text ?? "", title: artifact.title }),
  });
  return (
    <>
      {artifacts.map((artifact) => (
        <li key={artifact.artifactId}>
          <button disabled={read.isPending} onClick={() => read.mutate(artifact)} type="button">
            <FileText aria-hidden />
            <span>{artifact.title}</span>
          </button>
        </li>
      ))}
      {read.error ? (
        <li className="agent-error" role="alert">
          {formatPlatformError(read.error, t)}
        </li>
      ) : null}
      <Dialog closeLabel={t("common.close")} onClose={() => setShown(null)} open={!!shown} title={shown?.title ?? ""}>
        <MessageText markdown text={shown?.text ?? ""} />
      </Dialog>
    </>
  );
}
