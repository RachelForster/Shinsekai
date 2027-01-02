import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import "./MessageText.css";

const markdownComponents: Components = {
  a: ({ node: _node, ...props }) => (
    <a {...props} target={props.href?.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer" />
  ),
  table: ({ node: _node, ...props }) => (
    <div className="agent-markdown-table">
      <table {...props} />
    </div>
  ),
};

export function MessageText({ text, markdown = false }: { text: string; markdown?: boolean }) {
  if (markdown)
    return (
      <div className="agent-message-text agent-message-text--markdown">
        <Markdown components={markdownComponents} remarkPlugins={[remarkGfm]}>
          {text}
        </Markdown>
      </div>
    );
  const blocks = text.split(/```[^\n]*\n([\s\S]*?)(?:```|$)/g);
  return (
    <div className="agent-message-text">
      {blocks.map((block, index) =>
        index % 2 ? (
          <pre key={index}>
            <code>{block}</code>
          </pre>
        ) : (
          <span key={index}>{block}</span>
        ),
      )}
    </div>
  );
}
