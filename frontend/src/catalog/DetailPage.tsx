import {
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ExternalLink,
  FileDown,
} from "lucide-react";
import { ModelLogo } from "./CatalogPage";
import { type MedicalModel, linkLabels } from "./schema";

type Row = [string, string | undefined | string[]];
function Specs({ title, rows }: { title: string; rows: Row[] }) {
  const filled = rows.filter(([, v]) => v?.length);
  if (!filled.length) return null;
  return (
    <section className="panel catalog-section">
      <h2>{title}</h2>
      <dl className="model-specs">
        {filled.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {(Array.isArray(value) ? value : [value]).map((v, i) => (
                <bdi key={i}>{v}</bdi>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
function External({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <ExternalLink />
    </a>
  );
}
export function MissingPage() {
  return (
    <div className="panel catalog-empty">
      <BookOpen />
      <h1>صفحه پیدا نشد</h1>
      <p>نشانی را بررسی کنید یا به فهرست مدل‌ها بازگردید.</p>
      <a className="button primary" href="/medical-models">
        بازگشت به فهرست مدل‌ها <ArrowRight />
      </a>
    </div>
  );
}
export function DetailPage({ model: m }: { model: MedicalModel }) {
  const back = "/medical-models" + location.search;
  const links = (Object.keys(linkLabels) as (keyof typeof linkLabels)[]).filter(
    (k) => m.links[k],
  );
  return (
    <article className="model-detail">
      <nav className="catalog-crumbs" aria-label="مسیر صفحه">
        <a href="/">صفحه اصلی</a>
        <ChevronLeft />
        <a href={back}>مدل‌های پزشکی</a>
        <ChevronLeft />
        <bdi>{m.name}</bdi>
      </nav>
      <a className="back-models" href={back}>
        <ArrowRight />
        بازگشت به فهرست مدل‌ها
      </a>
      <header className="panel model-banner">
        <ModelLogo model={m} />
        <div>
          <h1>
            <bdi>{m.name}</bdi>
          </h1>
          {m.developer && (
            <p>
              <bdi>{m.developer}</bdi>
            </p>
          )}
        </div>
        <button className="primary" onClick={() => window.print()}>
          <FileDown />
          چاپ / ذخیره PDF
        </button>
      </header>
      {(m.description.fa || m.description.en) && (
        <section className="panel catalog-section">
          <h2>معرفی مدل</h2>
          {m.description.fa && <p>{m.description.fa}</p>}
          {m.description.en && (
            <p lang="en" dir="ltr">
              {m.description.en}
            </p>
          )}
        </section>
      )}
      <div className="spec-grid">
        <Specs
          title="مشخصات عمومی"
          rows={[
            ["توسعه‌دهنده", m.developer],
            ["سال انتشار", m.releaseYear?.toString()],
            ["تاریخ انتشار", m.releaseDate],
            ["زبان‌ها", m.supportedLanguages],
            ["دسته‌بندی", m.category],
            ["نوع دسترسی", m.accessType],
            ["مجوز", m.license],
          ]}
        />
        <Specs
          title="مشخصات فنی"
          rows={[
            ["مدل پایه", m.baseModel],
            ["تعداد پارامترها", m.parameters],
            ["نسخه‌ها", m.versions],
            ["معماری", m.architecture],
            ["داده‌های آموزشی", m.trainingData],
            ["روش آموزش", m.trainingMethods],
          ]}
        />
      </div>
      <Specs
        title="کاربردها و قابلیت‌ها"
        rows={[
          ["کاربردهای پزشکی", m.clinicalApplications],
          ["تخصص‌ها", m.medicalSpecialties],
          ["قابلیت‌ها", m.capabilities],
          ["نقاط قوت", m.strengths],
        ]}
      />
      {!!m.benchmarkResults.length && (
        <section className="panel catalog-section">
          <h2>نتایج ارزیابی منتشرشده</h2>
          <div className="published-scores">
            {m.benchmarkResults.map((r, i) => (
              <div key={i}>
                <strong dir="auto">{r.dataset}</strong>
                <b dir="auto">{r.score}</b>
                <p dir="auto">{r.context}</p>
                <External href={r.source}>منبع نتیجه</External>
              </div>
            ))}
          </div>
        </section>
      )}
      <Specs
        title="محدودیت‌ها و ایمنی"
        rows={[
          ["محدودیت‌ها", m.limitations],
          ["ملاحظات ایمنی و اخلاقی", m.safetyConsiderations],
          ["اعتبارسنجی بالینی", m.clinicalValidation],
        ]}
      />
      {(links.length > 0 || m.references.length > 0) && (
        <section className="panel catalog-section">
          <h2>منابع و دسترسی‌ها</h2>
          <div className="source-links">
            {links.map((k) => (
              <External href={m.links[k]!} key={k}>
                {linkLabels[k]}
              </External>
            ))}
            {m.references.map((r, i) => (
              <External key={i} href={r.url}>
                <bdi>{r.title}</bdi>
              </External>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
