import { createContext, useContext } from "react";
import { MessagesSquare } from "lucide-react";
import type { MedicalModel } from "./schema";
import type { Model } from "../types";
import { money } from "../credit";
import { rateLabel } from "../tariff";
import { matchesCheckpoint, sameRepository } from "./mapping";

export const ChatAccess = createContext<{
  models: Model[];
  start: (id: number) => void;
} | null>(null);
export function ChatLink({ profile }: { profile: MedicalModel }) {
  const access = useContext(ChatAccess);
  const choices =
    access?.models.filter((m) => matchesCheckpoint(profile, m)) ?? [];
  const blocked =
    access?.models.filter(
      (m) => m.pricing_blocked && sameRepository(profile, m),
    ) ?? [];
  return (
    <>
      {blocked.map((m) => (
        <small key={m.id}>
          {m.provider_name} · {rateLabel(m)}
        </small>
      ))}
      {choices.map((m) => (
        <div key={m.id}>
          <small>
            {rateLabel(m)} · هر میلیون توکن، ورودی{" "}
            {money(m.input_price_per_million_rial!)}
            {m.cached_input_price_per_million_rial != null && (
              <>، کش {money(m.cached_input_price_per_million_rial)}</>
            )} و خروجی{" "}
            {money(m.output_price_per_million_rial!)}
          </small>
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
        </div>
      ))}
    </>
  );
}
