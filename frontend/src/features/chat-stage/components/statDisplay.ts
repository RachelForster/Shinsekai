import { Clock, Coins, Gauge, Heart, Shield, Sparkles, Star, Target, Zap, type LucideIcon } from "lucide-react";

import type { ChatStat } from "../../../shared/platform/types";

const statIcons: Record<ChatStat["icon"], LucideIcon> = {
  clock: Clock,
  coins: Coins,
  gauge: Gauge,
  heart: Heart,
  shield: Shield,
  sparkles: Sparkles,
  star: Star,
  target: Target,
  zap: Zap,
};

export function statIcon(stat: ChatStat): LucideIcon {
  return statIcons[stat.icon] ?? Gauge;
}

export function formatStatNumber(value: number) {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
