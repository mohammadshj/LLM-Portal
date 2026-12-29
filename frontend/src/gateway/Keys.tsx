import { useState, useContext } from "react";
import { Plus, KeyRound } from "lucide-react";
import { Select } from "../Select";
import { Dialog, number } from "../ui";
import {
  AdminContext,
  Empty,
  Feedback,
  Pagination,
  params,
  SearchBox,
  stamp,
  Table,
  useResource,
  type Page,
} from "../admin/common";
import {
  Dates,
  Range,
  Spending,
  states,
  Status,
  type Config,
  type Managed,
} from "./shared";
import { actions, KeyEditor } from "./KeyEditor";

function History({ item, close }: { item: Managed; close: () => void }) {
  const [page, move] = useState(1);
  const { data, error, refresh } = useResource<
    Page<{
      action: string;
      created_at: string;
      actor__username: string;
      changes: Record<string, unknown>;
    }>
  >("api-keys/" + item.id + "/?page=" + page);
  return (
    <Dialog title={item.name} onClose={close}>
      <div className="adm-form">
        <bdi>{item.masked}</bdi>
        {item.description}
        <Dates item={item} />
        <Spending item={item} />
        <div>
          در دقیقه {number(item.rpm)} درخواست و {number(item.tpm)} توکن ·
          هم‌زمان {number(item.concurrency)}
        </div>
        <div>
          شبکه‌ها <bdi>{item.networks.join(", ") || "بدون محدودیت"}</bdi>
        </div>
        <h3>تاریخچه تغییرات</h3>
        {!data ? (
          <Feedback error={error} retry={refresh} />
        ) : (
          <>
            {data.results.map((entry, i) => (
              <div key={i}>
                {stamp(entry.created_at)} · <bdi>{entry.actor__username}</bdi> ·{" "}
                {actions[entry.action]}
                {Object.keys(entry.changes).length > 0 && (
                  <details>
                    <summary>جزئیات تغییر</summary>
                    <code dir="ltr">{JSON.stringify(entry.changes)}</code>
                  </details>
                )}
              </div>
            ))}
            <Pagination data={data} change={move} />
          </>
        )}
      </div>
    </Dialog>
  );
}
export default function Keys() {
  const { go } = useContext(AdminContext);
  const [filters, set] = useState<Record<string, string>>({
    user: new URLSearchParams(location.search).get("user") || "",
  });
  const [page, move] = useState(1);
  const [dialog, open] = useState<{ action: string; item?: Managed }>();
  const { data, error, refresh } = useResource<
    Page<Managed> & { config: Config }
  >("api-keys/?" + params({ ...filters, page }), 160);
  function update(k: string, v: string) {
    set((prev) => ({ ...prev, [k]: v }));
    move(1);
  }
  return (
    <section className="gw">
      <div className="adm-line">
        <h2>کلیدهای دسترسی</h2>
        <button onClick={() => go("/settings/api-usage/")}>گزارش مصرف</button>
        <button className="primary" onClick={() => open({ action: "issue" })}>
          <Plus />
          صدور کلید
        </button>
      </div>
      {data && !data.config.enabled && (
        <p className="gw-warning">
          درگاه عمومی خاموش است. <a href="/settings/system/">تنظیمات درگاه</a>
        </p>
      )}
      <div className="adm-tools gw-filters">
        <SearchBox
          label="جست‌وجوی کاربر یا کلید"
          value={filters.q || ""}
          change={(v) => update("q", v)}
        />
        {["user", "model"].map((k, i) => (
          <label key={k}>
            شناسه {i ? "مدل" : "کاربر"}
            <input
              type="number"
              min="1"
              value={filters[k] || ""}
              onChange={(e) => update(k, e.target.value)}
            />
          </label>
        ))}
        <Select
          aria-label="وضعیت"
          value={filters.status || ""}
          onChange={(e) => update("status", e.target.value)}
        >
          <option value="">همه وضعیت‌ها</option>
          {Object.entries(states).map(([v, s]) => (
            <option key={v} value={v}>
              {s}
            </option>
          ))}
        </Select>
        <Select
          aria-label="مرتب‌سازی"
          value={filters.sort || "-created_at"}
          onChange={(e) => update("sort", e.target.value)}
        >
          <option value="-created_at">تازه‌ترین</option>
          <option value="expires_at">انقضای زودتر</option>
          <option value="-spent_rial">پرهزینه‌ترین</option>
          <option value="name">نام کلید</option>
        </Select>
        <span>انقضا</span>
        <Range update={update} />
      </div>
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <>
          {!data.results.length ? (
            <Empty />
          ) : (
            <Table
              columns={[
                "کلید و کاربر",
                "وضعیت",
                "عملیات",
                "اعتبار زمانی",
                "هزینه",
                "مصرف",
                "آخرین استفاده",
              ]}
            >
              {data.results.map((item) => (
                <tr key={item.id}>
                  <td>
                    <button
                      className="adm-name"
                      onClick={() => open({ action: "history", item })}
                    >
                      <KeyRound /> {item.name}
                    </button>
                    <small>
                      <bdi>{item.username}</bdi> · #{number(item.id)}
                    </small>
                    <bdi>{item.masked}</bdi>
                  </td>
                  <td>
                    <Status item={item} config={data.config} />
                    <small>{item.revealed ? "تحویل شده" : "تحویل نشده"}</small>
                  </td>
                  <td>
                    <div className="gw-actions">
                      <button
                        onClick={() =>
                          go("/settings/api-usage/?key=" + item.id)
                        }
                      >
                        گزارش
                      </button>
                      {item.status !== "revoked" &&
                        [
                          "edit",
                          "renew",
                          item.suspended || !item.enabled
                            ? "activate"
                            : "suspend",
                          "replace",
                          "revoke",
                        ].map((action) => (
                          <button
                            key={action}
                            className={action === "revoke" ? "danger" : ""}
                            onClick={() => open({ action, item })}
                          >
                            {actions[action]}
                          </button>
                        ))}
                    </div>
                  </td>
                  <td>
                    <Dates item={item} />
                  </td>
                  <td>
                    <Spending item={item} />
                  </td>
                  <td>
                    {number(item.request_count)} درخواست
                    <small>{number(item.tokens)} توکن</small>
                  </td>
                  <td>{stamp(item.last_used_at)}</td>
                </tr>
              ))}
            </Table>
          )}
          <Pagination data={data} change={move} />
          {dialog &&
            (dialog.action === "history" ? (
              <History item={dialog.item!} close={() => open(undefined)} />
            ) : (
              <KeyEditor
                {...dialog}
                user={filters.user}
                config={data.config}
                close={() => open(undefined)}
                saved={() => {
                  open(undefined);
                  refresh();
                }}
              />
            ))}
        </>
      )}
    </section>
  );
}
