import { createContext, useContext } from "react";
import { MessagesSquare } from "lucide-react";
import type { MedicalModel } from "./schema";
import type { Model } from "../types";
import { matchesCheckpoint } from "./mapping";

export const ChatAccess = createContext<{
  models: Model[];
  start: (id: number) => void;
} | null>(null);
export function ChatLink({ profile }: { profile: MedicalModel }) {
  const access = useContext(ChatAccess);
  const choices =
    access?.models.filter((m) => matchesCheckpoint(profile, m)) ?? [];
  return choices.map((m) => (
    <button
      type="button"
      className="button primary launch-chat"
      key={m.id}
      onClick={() => access?.start(m.id)}
    >
      <MessagesSquare />
      گفتگو با این مدل
      {choices.length > 1 && (
        <bdi>
          {m.provider_name} · {m.model_id}
        </bdi>
      )}
    </button>
  ));
}
