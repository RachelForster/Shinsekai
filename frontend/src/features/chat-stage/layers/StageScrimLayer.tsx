export function StageScrimLayer({ hidden = false }: { hidden?: boolean }) {
  if (hidden) {
    return null;
  }
  return <div aria-hidden className="chat-stage__scrim" />;
}
