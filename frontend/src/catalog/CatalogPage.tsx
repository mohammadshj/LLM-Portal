import { Select } from "../Select";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Cpu,
  Layers3,
  LayoutGrid,
  List,
  Search,
  SlidersHorizontal,
  RotateCcw,
} from "lucide-react";
import { models, catalogHasErrors } from "./data";
import { facetValues, facets, searchModels, type Facet } from "./search";
import type { MedicalModel } from "./schema";
import "./catalog.css";
import { Helix, NeuralWave } from "../MedicalArt";
import { ChatLink } from "./ChatLink";

const thumbnails = import.meta.glob<string>("../assets/model-thumbnails/*.webp", {
  eager: true,
  import: "default",
  query: "?url",
});

export function ModelLogo({ model }: { model: MedicalModel }) {
  const [failed, setFailed] = useState(false);
  return model.logo && !failed ? (
    <span className="medical-logo">
      <img src={model.logo} onError={() => setFailed(true)} alt="" />
    </span>
  ) : (
    <span className="model-symbol" aria-hidden="true">
      <Cpu />
    </span>
  );
}

function ModelCover({ model }: { model: MedicalModel }) {
  const [failed, setFailed] = useState(false);
  const thumbnail = thumbnails[`../assets/model-thumbnails/${model.slug}.webp`];
  return (
    <div className="model-cover" aria-hidden="true">
      {!model.logo && thumbnail && !failed ? (
        <img
          className="model-thumbnail"
          src={thumbnail}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <>
          <NeuralWave />
          <ModelLogo model={model} />
        </>
      )}
    </div>
  );
}

export function ModelCard({
  model,
  query,
  wide = false,
}: {
  model: MedicalModel;
  query: string;
  wide?: boolean;
}) {
  const summary = model.description.fa || model.description.en;
  const title = (
    <h2>
      <bdi>{model.name}</bdi>
    </h2>
  );
  return (
    <article className="panel model-card">
      <a className="model-link" href={"/medical-models/" + model.slug + query}>
        {wide && <ModelCover model={model} />}
        <div className="model-card-top">
          {wide ? title : <ModelLogo model={model} />}
          {model.releaseYear && (
            <span className="model-year">
              <CalendarDays />
              {model.releaseYear.toLocaleString("fa-IR", {
                useGrouping: false,
              })}
            </span>
          )}
        </div>
        {!wide && title}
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
      <ChatLink profile={model} />
    </article>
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
  useEffect(() => {
    function read() {
      const next = new URLSearchParams(location.search);
      setParams(next);
      setAdvanced(
        (Object.keys(facets) as Facet[]).slice(2).some((k) => next.has(k)),
      );
    }
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const list = params.get("view") === "list";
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
  function clearFilters() {
    const next = new URLSearchParams();
    if (list) next.set("view", "list");
    update(next);
  }
  function facet(key: Facet) {
    const choices = [
      ...new Set(models.flatMap((m) => facetValues(m, key))),
    ].sort((a, b) => a.localeCompare(b, "fa", { numeric: true }));
    if (!choices.length) return null;
    return (
      <Select
        className="catalog-select"
        key={key}
        caption={facets[key]}
        value={params.get(key) || ""}
        onChange={(e) => change(key, e.target.value)}
      >
        <option value="">همه</option>
        {choices.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </Select>
    );
  }
  return (
    <>
      <div className="catalog-heading">
        <span className="welcome-mark">
          <Layers3 />
        </span>
        <div>
          <h1>کاتالوگ مدل‌های زبانی پزشکی</h1>
          <p>نام، کاربرد و مشخصات علمی مدل‌ها را جستجو کنید.</p>
        </div>
        <Helix />
      </div>
      {catalogHasErrors && (
        <p className="error banner" role="alert">
          برخی شناسنامه‌ها به دلیل خطای داده در دسترس نیستند.
        </p>
      )}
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
        <div className="view-switch" role="group" aria-label="شیوه نمایش">
          <button
            aria-pressed={!list}
            aria-label="نمای شبکه‌ای"
            onClick={() => change("view", "")}
          >
            <LayoutGrid />
          </button>
          <button
            aria-pressed={list}
            aria-label="نمای فهرست"
            onClick={() => change("view", "list")}
          >
            <List />
          </button>
        </div>
        <p role="status">
          <strong>{hits.length.toLocaleString("fa-IR")}</strong> مدل
        </p>
        {[...params.keys()].some((key) => key !== "view") && (
          <button onClick={clearFilters}>
            <RotateCcw />
            پاک کردن فیلترها
          </button>
        )}
        <label>
          مرتب‌سازی{" "}
          <Select
            value={params.get("sort") || "name"}
            onChange={(e) => change("sort", e.target.value)}
          >
            <option value="name">نام مدل (A–Z)</option>
            <option value="reverse">نام مدل (Z–A)</option>
            <option value="newest">جدیدترین</option>
            <option value="oldest">قدیمی‌ترین</option>
          </Select>
        </label>
      </div>
      {hits.length ? (
        <div className={list ? "model-grid medical-list" : "model-grid"}>
          {hits.map((m) => (
            <ModelCard
              key={m.id}
              model={m}
              query={location.search}
              wide={!list}
            />
          ))}
        </div>
      ) : (
        <div className="panel catalog-empty">
          <Search />
          <h2>مدلی پیدا نشد</h2>
          <p>عبارت جستجو یا فیلترهای انتخابی را تغییر دهید.</p>
          <button onClick={clearFilters}>نمایش همه مدل‌ها</button>
        </div>
      )}
    </>
  );
}
