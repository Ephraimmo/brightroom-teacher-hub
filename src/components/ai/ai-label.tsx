import { Sparkles } from "lucide-react";

/**
 * The label every AI answer carries (P10-01), so nobody mistakes it for a
 * teacher's words. Use it under each answer the AI features show.
 */
export function AiLabel({ text }: { text: string }) {
  return (
    <p className="ai-label">
      <Sparkles aria-hidden="true" className="inline-icon" />
      {text}
    </p>
  );
}
