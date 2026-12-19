import { memo } from "react";
import { CatalogPage } from "../catalog/CatalogPage";
import { DetailPage, MissingPage } from "../catalog/DetailPage";
import { models } from "../catalog/data";
import { HomePage } from "./HomePage";
import { Brand, brand } from "../Brand";
import { informationLinks } from "./navigation";
import "./portal.css";

function GlobalFooter({ notice }: { notice: (title: string) => void }) {
  return (
    <footer className="global-footer">
      <div>
        <Brand />
        <p>آشنایی با مدل‌های زبانی پزشکی و گفتگو با هوش مصنوعی</p>
      </div>
      <nav aria-label="پیوندهای پورتال">
        <a href="/chat">گفتگو</a>
        <a href="/medical-models">کاتالوگ مدل‌ها</a>
        {informationLinks.map(({ title: t }) => (
          <button key={t} onClick={() => notice(t)}>
            {t}
          </button>
        ))}
      </nav>
      <small>© تمامی حقوق برای {brand.organization} محفوظ است.</small>
    </footer>
  );
}

export const PublicPortal = memo(function PublicPortal({
  path,
  notice,
}: {
  path: string;
  notice: (title: string) => void;
}) {
  const model = models.find((m) => path === "/medical-models/" + m.slug);
  return (
    <main
      className={"portal-content" + (path === "/" ? " home-content" : "")}
      tabIndex={-1}
      id="portal-content"
    >
      {path === "/" ? (
        <HomePage />
      ) : path === "/medical-models" ? (
        <CatalogPage />
      ) : model ? (
        <DetailPage model={model} />
      ) : (
        <MissingPage />
      )}
      <GlobalFooter notice={notice} />
    </main>
  );
});
