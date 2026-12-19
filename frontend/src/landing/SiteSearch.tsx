import { useId, useState } from "react";
import { ArrowUpLeft, Search } from "lucide-react";
import { models } from "../catalog/data";
import { matches, normalize } from "../catalog/search";
import { navigation } from "./navigation";

export function SiteSearch({
  notice,
  go,
}: {
  notice: (title: string) => void;
  go: (path: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const id = useId();
  const pages = navigation.filter((p) =>
    normalize(p.title).includes(normalize(query)),
  );
  const hits = models.filter((m) => matches(m, query));
  const results = [
    ...pages,
    ...hits.map((m) => ({ title: m.name, href: "/medical-models/" + m.slug })),
  ];
  return (
    <form
      className="search site-search"
      role="search"
      aria-label="جستجو در سایت"
      onSubmit={(e) => {
        e.preventDefault();
        if (!query.trim()) return;
        setOpen(false);
        if (results.length === 1) {
          const first = results[0];
          if (first.href) go(first.href);
          else {
            notice(first.title);
          }
        } else go("/medical-models?q=" + encodeURIComponent(query.trim()));
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <button className="icon" aria-label="جستجو">
        <Search />
      </button>
      <input
        type="search"
        dir="auto"
        aria-label="جستجو در سایت"
        value={query}
        placeholder="جستجو در سایت…"
        aria-controls={open && query.trim() ? id : undefined}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setOpen(true);
          setQuery(e.target.value);
        }}
      />
      {open && query.trim() && (
        <div className="search-results" id={id}>
          {results.length ? (
            results.slice(0, 7).map((r) =>
              r.href ? (
                <a key={r.href} href={r.href} onClick={() => setOpen(false)}>
                  <bdi>{r.title}</bdi>
                  <ArrowUpLeft />
                </a>
              ) : (
                <button
                  type="button"
                  key={r.title}
                  onClick={() => {
                    setOpen(false);
                    notice(r.title);
                  }}
                >
                  {r.title}
                </button>
              ),
            )
          ) : (
            <p role="status">نتیجه‌ای پیدا نشد.</p>
          )}
        </div>
      )}
    </form>
  );
}
