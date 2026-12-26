import { Select } from "../Select";
import { rateLabel } from "../tariff";
import { useState, useContext } from "react";
import { Settings2, Plus } from "lucide-react";
import { type Registry, type Row } from "../providerApi";
import ModelEditor from "../ModelEditor";
import {
  ModelIcon,
  ModelDetails,
  CapabilityIcons,
  labels,
} from "../ModelCatalog";
import { money } from "../credit";
import {
  AdminContext,
  Empty,
  Feedback,
  Pagination,
  params,
  SearchBox,
  Table,
  useCommit,
  useResource,
  type Page,
} from "./common";

export default function Models() {
  const { go } = useContext(AdminContext);
  const {
    data: registry,
    error: failure,
    refresh: retry,
  } = useResource<Registry>("providers/");
  const [filters, set] = useState<Record<string, string>>({});
  const [page, move] = useState(1),
    [selected, select] = useState<number[]>([]);
  const [editor, edit] = useState<Row>();
  const { data, error, refresh } = useResource<Page<Row>>(
    "providers/?" + params({ catalog: 1, ...filters, page }),
    160,
  );
  const { ask, dialog } = useCommit();
  function change(k: string, v: string) {
    set({ ...filters, [k]: v });
    move(1);
    select([]);
  }
  function reload() {
    select([]);
    edit(undefined);
    refresh();
  }
  if (!registry) return <Feedback error={failure} retry={retry} />;
  return (
    <>
      <div className="adm-line">
        <h2>مدل‌ها و تعرفه‌ها</h2>
        <button onClick={() => go("/settings/providers/")}>
          <Plus /> افزودن از سرویس
        </button>
      </div>
      <div className="adm-tools">
        <SearchBox
          label="جست‌وجوی مدل، شناسه یا سرویس"
          value={filters.q || ""}
          change={(v) => change("q", v)}
        />
        <Select
          aria-label="سرویس"
          onChange={(e) => {
            const v = e.target.value;
            set({
              ...filters,
              provider: v === "demo" ? "" : v,
              provider_type: v === "demo" ? v : "",
            });
            move(1);
            select([]);
          }}
        >
          <option value="">همهٔ سرویس‌ها</option>
          <option value="demo">نمایشی</option>
          {registry.connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="وضعیت"
          onChange={(e) => change("status", e.target.value)}
        >
          <option value="">همهٔ وضعیت‌ها</option>
          <option value="enabled">فعال</option>
          <option value="disabled">غیرفعال</option>
          <option value="unpriced">بدون تعرفهٔ کامل</option>
          <option value="missing">غایب</option>
        </Select>
        <Select
          aria-label="قابلیت"
          onChange={(e) => change("flag", e.target.value)}
        >
          <option value="">همهٔ قابلیت‌ها</option>
          {registry.flags.map((k) => (
            <option key={k} value={k}>
              {labels[k] || k}
            </option>
          ))}
        </Select>
      </div>
      <div className="adm-line">
        <small>تعرفهٔ فروش برای یک میلیون توکن · تومان</small>
        {selected.length > 0 &&
          [true, false].map((enabled) => (
            <button
              key={String(enabled)}
              onClick={() =>
                ask({
                  text:
                    (enabled ? "انتشار" : "توقف انتشار") +
                    " برای " +
                    selected.length +
                    " مدل انتخاب‌شده؟",
                  path: "providers/",
                  body: {
                    action: "publish_catalog",
                    models: selected,
                    enabled,
                  },
                  done: reload,
                })
              }
            >
              {enabled ? "انتشار گروهی" : "توقف گروهی"}
            </button>
          ))}
      </div>
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <>
          {data.results.length ? (
            <Table
              columns={[
                <input
                  type="checkbox"
                  aria-label="انتخاب صفحه"
                  checked={selected.length === data.results.length}
                  onChange={(e) =>
                    select(
                      e.target.checked ? data.results.map((m) => m.id) : [],
                    )
                  }
                />,
                "مدل",
                "سرویس",
                "قابلیت‌ها",
                "ورودی",
                "کش",
                "خروجی",
                "انتشار",
                "تنظیمات",
              ]}
            >
              {data.results.map((m) => (
                <tr key={m.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"انتخاب " + m.name}
                      checked={selected.includes(m.id)}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...selected, m.id]
                            : selected.filter((id) => id !== m.id),
                        )
                      }
                    />
                  </td>
                  <td>
                    <div className="adm-model">
                      <ModelIcon name={m.name} logo={m.logo_key} />
                      <details>
                        <summary>
                          <bdi>{m.name}</bdi>
                        </summary>
                        <ModelDetails model={m} showTariffs={false} />
                      </details>
                    </div>
                    <small dir="ltr">{m.model_id}</small>
                    {m.pricing_currency === "USD" && (
                      <small>{rateLabel(m)}</small>
                    )}
                  </td>
                  <td>
                    <bdi>{m.provider_name}</bdi>
                  </td>
                  <td>
                    <CapabilityIcons model={m} />
                  </td>
                  {[
                    m.input_price_per_million_rial,
                    m.cached_input_price_per_million_rial ?? m.input_price_per_million_rial,
                    m.output_price_per_million_rial,
                  ].map((n, i) => (
                    <td key={i}>
                      {n === null
                        ? m.pricing_currency === "USD"
                          ? "ناموجود"
                          : "تعیین نشده"
                        : money(n)}
                    </td>
                  ))}
                  <td>
                    <span className="adm-badge" data-on={m.available}>
                      {m.available
                        ? "منتشرشده"
                        : m.availability_status === "missing"
                          ? "غایب"
                          : !m.can_chat
                            ? "غیرگفتگویی"
                            : m.enabled
                              ? "آماده نیست"
                              : "غیرفعال"}
                    </span>
                  </td>
                  <td>
                    <button
                      className="icon"
                      aria-label={"تنظیمات " + m.name}
                      onClick={() => edit(m)}
                    >
                      <Settings2 />
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty />
          )}
          <Pagination
            data={data}
            change={(p) => {
              move(p);
              select([]);
            }}
          />
        </>
      )}
      {editor && (
        <ModelEditor
          connection={editor.provider_id ?? null}
          id={editor.id}
          registry={registry}
          close={() => edit(undefined)}
          saved={async () => reload()}
        />
      )}
      {dialog}
    </>
  );
}
