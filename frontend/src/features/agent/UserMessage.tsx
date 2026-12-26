import { useMemo, type ComponentType } from "react";
import { Image as ImageIcon } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useI18n } from "../../shared/i18n";
import { frontendMessages } from "../../shared/i18n/messages";

// Match only the exact envelope written by AgentComposer, including older sessions in other languages.
const labels = new Set(Object.values(frontendMessages).map((messages) => messages["agent.image.context"]));
function unpack(text: string) {
  const end = text.lastIndexOf("\n\n");
  const start = text.lastIndexOf("\n\n", end - 1);
  if (start < 1 || !labels.has(text.slice(start + 2, end))) return;
  try {
    const description: unknown = JSON.parse(text.slice(end + 2));
    if (typeof description === "string" && description.trim()) return { question: text.slice(0, start), description };
  } catch {
    // Malformed or hand-written messages stay visible verbatim.
  }
}

export function UserMessage({
  text,
  thumbnail,
  Text,
}: {
  text: string;
  thumbnail?: string;
  Text: ComponentType<{ text: string }>;
}) {
  const { t } = useI18n();
  const image = useMemo(() => unpack(text), [text]);
  if (!image) return <Text text={text} />;
  return (
    <>
      {thumbnail && <img className="agent-sent-image" src={thumbnail} alt={t("agent.image.sent")} />}
      <Text text={image.question} />
      <details className="agent-recognition">
        <summary>
          <ImageIcon aria-hidden size={15} />
          {t("agent.image.details")}
        </summary>
        <div className="agent-message-text agent-message-text--markdown">
          <Markdown
            remarkPlugins={[remarkGfm]}
            skipHtml
            components={{ img: () => null, a: ({ children }) => <>{children}</> }}
          >
            {image.description}
          </Markdown>
        </div>
      </details>
    </>
  );
}
