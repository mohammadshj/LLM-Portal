import { useState } from "react";
import { Badge, stamp } from "../admin/common";
import { number } from "../ui";
import { money } from "../credit";
import { isoDay, local } from "./dates";
import "../admin/admin.css";
import "./gateway.css";

export type Config = {
  enabled: boolean;
  base_url: string;
  default_days: number;
  max_days: number;
  warning_days: number;
  rpm: number;
  tpm: number;
  concurrency: number;
  limit_rial: number | null;
};
export type Key = {
  id: number;
  name: string;
  status: string;
  masked: string;
  revealed: boolean;
  created_at: string;
  starts_at: string;
  expires_at: string;
  last_used_at: string | null;
  seconds_remaining: number;
  rpm: number;
  tpm: number;
  concurrency: number;
  limit_rial: number | null;
  spent_rial: number;
  held_rial: number;
  tokens: number;
  request_count: number;
};
export type Managed = Key & {
  user: number;
  username: string;
  description: string;
  models: number[];
  restricted: boolean;
  enabled: boolean;
  suspended: boolean;
  networks: string[];
  version: number;
};
export const states: Record<string, string> = {
  active: "فعال",
  disabled: "غیرفعال",
  expired: "منقضی",
  revoked: "باطل",
  suspended: "معلق",
  scheduled: "آغاز نشده",
  soon: "نزدیک انقضا",
};
export function Status({ item, config }: { item: Key; config: Config }) {
  const days = Math.ceil(item.seconds_remaining / 86400);
  const label = states[item.status];
  return (
    <div>
      <Badge on={item.status === "active"} label={label} off={label} />
      {days > 0 && item.status !== "revoked" && (
        <small className={days <= config.warning_days ? "gw-warning" : ""}>
          {number(days)} روز مانده
        </small>
      )}
    </div>
  );
}
export function Spending({ item }: { item: Key }) {
  const cap = item.limit_rial;
  return (
    <div>
      {money(item.spent_rial)}
      <small>سقف {cap === null ? "نامحدود" : money(cap)}</small>
      {cap !== null && (
        <progress
          aria-label="مصرف سقف"
          max={cap || 1}
          value={cap ? item.spent_rial : 1}
        />
      )}
      {item.held_rial > 0 && <small>رزرو {money(item.held_rial)}</small>}
    </div>
  );
}
export function Dates({ item }: { item: Key }) {
  return (
    <div>
      انقضا {stamp(item.expires_at)}
      <small>شروع {stamp(item.starts_at)}</small>
      <small>صدور {stamp(item.created_at)}</small>
    </div>
  );
}
export function DateTime({
  name,
  title,
  value,
}: {
  name: string;
  title: string;
  value: Date;
}) {
  const [date, time] = local(value);
  return (
    <div className="gw-date">
      <label>
        {title} (شمسی)
        <input
          name={name}
          dir="ltr"
          required
          defaultValue={date}
          placeholder="۱۴۰۵/۰۱/۰۱"
        />
      </label>
      <label>
        ساعت تهران
        <input
          type="time"
          required
          dir="ltr"
          name={name + "Time"}
          defaultValue={time}
        />
      </label>
    </div>
  );
}
export function Range({
  update,
}: {
  update: (key: string, value: string) => void;
}) {
  return (
    <>
      {["from", "to"].map((k, i) => (
        <Day
          key={k}
          label={(i ? "تا" : "از") + " تاریخ شمسی"}
          update={(v) => update(k, v)}
        />
      ))}
    </>
  );
}
function Day({
  label,
  update,
}: {
  label: string;
  update: (val: string) => void;
}) {
  const [value, set] = useState("");
  const invalid = value && !isoDay(value);
  return (
    <label>
      {label}
      <input
        dir="ltr"
        placeholder="۱۴۰۵/۰۱/۰۱"
        value={value}
        aria-invalid={!!invalid}
        onChange={(e) => {
          set(e.target.value);
          if (!e.target.value || isoDay(e.target.value))
            update(isoDay(e.target.value));
        }}
      />
      {invalid && <small role="alert">تاریخ معتبر وارد کنید</small>}
    </label>
  );
}
