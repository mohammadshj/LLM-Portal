import { memo } from "react";
import { CatalogPage } from "../catalog/CatalogPage";
import { DetailPage, MissingPage } from "../catalog/DetailPage";
import { models } from "../catalog/data";
import { HomePage } from "./HomePage";
import { GlobalFooter } from "./GlobalFooter";
import "./portal.css";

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
