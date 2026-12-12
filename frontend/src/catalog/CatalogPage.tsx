import { useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Cpu,
  Layers3,
  Search,
  SlidersHorizontal,
  RotateCcw,
} from "lucide-react";
import { models } from "./data";
import { facetValues, facets, searchModels, type Facet } from "./search";
import type { MedicalModel } from "./schema";
import "./catalog.css";

export function ModelLogo({ model }: { model: MedicalModel }) {
  const [failed, setFailed] = useState(false);
  return model.logo && !failed ? (
    <span className="model-logo">
      <img src={model.logo} onError={() => setFailed(true)} alt="" />
    </span>
  ) : (
    <span className="model-symbol" aria-hidden="true">
      <Cpu />
    </span>
  );
}
function ModelCard({ model, query }: { model: MedicalModel; query: string }) {
  const summary = model.description.fa || model.description.en;
  return (
    <a
      className="panel model-card"
      href={"/medical-models/" + model.slug + query}
    >
      <div className="model-card-top">
        <ModelLogo model={model} />
        {model.releaseYear && (
          <span className="model-year">
            <CalendarDays />
            {model.releaseYear.toLocaleString("fa-IR", { useGrouping: false })}
          </span>
        )}
      </div>
      <h2>
        <bdi>{model.name}</bdi>
      </h2>
      {model.developer && (
        <p className="model-developer">
          توسعه‌دهنده‌ · <bdi>{model.developer}</bdi>
        </p>
      )}
      {summary && (
        <p className="model-summary" dir="auto">
          {summary}
        </p>
      )}
      <div className="model-tags">
        {[...model.category, ...model.parameters, model.accessType]
          .filter(Boolean)
          .map((tag) => (
            <bdi key={tag}>{tag}</bdi>
          ))}
      </div>
      <span className="model-action">
        مشاهده جزئیات <ArrowLeft />
      </span>
    </a>
  );
}

export function CatalogPage() {
  const [params, setParams] = useState(
    () => new URLSearchParams(location.search),
  );
  const keys = Object.keys(facets) as Facet[];
  const hits = searchModels(models, params);
  const [advanced, setAdvanced] = useState(() =>
    keys.slice(2).some((k) => params.has(k)),
  );
  function update(next: URLSearchParams) {
    const query = next.toString();
    window.history.replaceState(
      null,
      "",
      "/medical-models" + (query ? "?" + query : ""),
    );
    setParams(next);
  }
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    update(next);
  }
  function facet(key: Facet) {
    const choices = [
      ...new Set(models.flatMap((m) => facetValues(m, key))),
    ].sort((a, b) => a.localeCompare(b, "fa", { numeric: true }));
    if (!choices.length) return null;
    return (
      <label className="catalog-select" key={key}>
        <span>{facets[key]}</span>
        <select
          value={params.get(key) || ""}
          onChange={(e) => change(key, e.target.value)}
        >
          <option value="">همه</option>
          {choices.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <>
      <div className="catalog-heading">
        <span className="welcome-mark">
          <Layers3 />
        </span>
        <h1>معرفی مدل‌های زبانی بزرگ حوزه پزشکی</h1>
      </div>
      <section
        className="panel catalog-tools"
        aria-label="جستجو و فیلتر مدل‌ها"
      >
        <div className="catalog-tool-row">
          <label className="search catalog-search">
            <Search />
            <input
              type="search"
              dir="auto"
              aria-label="جستجوی مدل یا توسعه‌دهنده"
              value={params.get("q") || ""}
              onChange={(e) => change("q", e.target.value)}
              placeholder="جستجوی نام مدل، توسعه‌دهنده یا کاربرد…"
            />
          </label>
          {keys.slice(0, 2).map(facet)}
          <button
            className="filter-toggle"
            onClick={() => setAdvanced(!advanced)}
            aria-expanded={advanced}
            aria-controls="extra-filters"
          >
            <SlidersHorizontal />
            فیلترهای بیشتر
          </button>
        </div>
        <div id="extra-filters" hidden={!advanced} className="extra-filters">
          {keys.slice(2).map(facet)}
        </div>
      </section>
      <div className="results-bar">
        <p role="status">
          <strong>{hits.length.toLocaleString("fa-IR")}</strong> مدل
        </p>
        {params.size > 0 && (
          <button onClick={() => update(new URLSearchParams())}>
            <RotateCcw />
            پاک کردن فیلترها
          </button>
        )}
        <label>
          مرتب‌سازی{" "}
          <select
            value={params.get("sort") || "name"}
            onChange={(e) => change("sort", e.target.value)}
          >
            <option value="name">نام مدل (A–Z)</option>
            <option value="reverse">نام مدل (Z–A)</option>
            <option value="newest">جدیدترین</option>
            <option value="oldest">قدیمی‌ترین</option>
          </select>
        </label>
      </div>
      {hits.length ? (
        <div className="model-grid">
          {hits.map((m) => (
            <ModelCard key={m.id} model={m} query={location.search} />
          ))}
        </div>
      ) : (
        <div className="panel catalog-empty">
          <Search />
          <h2>مدلی پیدا نشد</h2>
          <p>عبارت جستجو یا فیلترهای انتخابی را تغییر دهید.</p>
          <button onClick={() => update(new URLSearchParams())}>
            نمایش همه مدل‌ها
          </button>
        </div>
      )}
    </>
  );
}
