import { useColorScheme } from "../theme/useColorScheme";

const PICTURES = {
  celebrating: "/onboarding-catgirl-complete.png",
  starting: "/chat-init-catgirl.gif",
  waiting: "/chat-empty-catgirl.png",
} as const;

interface MascotProps {
  className?: string;
  /** What she is doing on this screen. */
  mood: keyof typeof PICTURES;
}

/** The app's catgirl. Dusk has one of its own, who is the same on every screen. */
export function Mascot({ className, mood }: MascotProps) {
  const dusk = useColorScheme() === "dusk";
  return <img alt="" className={className} draggable={false} src={dusk ? "/dusk-catgirl.png" : PICTURES[mood]} />;
}
