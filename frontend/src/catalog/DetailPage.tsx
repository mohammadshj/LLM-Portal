import { useState } from "react";
import { ChatLink } from "./ChatLink";
import { Dialog } from "../ui";
import {
  Layers3,
  ShieldCheck,
  Microscope,
  Stethoscope,
  ArrowRight,
  BookOpen,
  ExternalLink,
  FileDown,
  Image as ImageIcon,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ModelLogo } from "./CatalogPage";
import { type MedicalModel, linkLabels } from "./schema";

// Vite includes only the URLs here. Each model's files load on demand.
const assets = import.meta.glob<string>(
  "../assets/medical-models/*.{png,jpg,jpeg,pdf}",
  { eager: true, import: "default", query: "?url" },
);

function CatalogPreview({ name, src }: { name: string; src: string }) {
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const title = "کاتالوگ " + name;
  return (
    <>
      <section className="panel catalog-section catalog-preview">
        <h2>
          <ImageIcon />
          پیش‌نمایش کاتالوگ
        </h2>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={"نمایش تصویر کامل " + title}
          onClick={() => setOpen(true)}
        >
          <img
            src={src}
            alt={title}
            loading="lazy"
            onError={() => setFailed(true)}
          />
          <span>
            <Maximize2 />
            نمایش تصویر کامل
          </span>
        </button>
      </section>
      {open && (
        <Dialog
          title={title}
          onClose={() => {
            setOpen(false);
            setZoom(false);
          }}
        >
          <div className="catalog-viewer">
            <div className="catalog-viewport" tabIndex={zoom ? 0 : undefined}>
              <img src={src} alt={title} data-zoom={zoom} />
            </div>
            <button type="button" onClick={() => setZoom(!zoom)}>
              {zoom ? <ZoomOut /> : <ZoomIn />}
              {zoom ? "نمایش کامل" : "بزرگ‌نمایی"}
            </button>
            <a href={src} target="_blank" rel="noopener noreferrer">
              <ExternalLink />
              تصویر اصلی
            </a>
          </div>
        </Dialog>
      )}
    </>
  );
}

type Row = [string, string | undefined | string[]];
function Specs({ title, rows }: { title: string; rows: Row[] }) {
  const Icon = title.includes("عمومی")
    ? Layers3
    : title.includes("فنی")
      ? Microscope
      : title.includes("کاربرد")
        ? Stethoscope
        : ShieldCheck;
  const filled = rows.filter(([, v]) => v?.length);
  if (!filled.length) return null;
  return (
    <section className="panel catalog-section">
      <h2>
        <Icon />
        {title}
      </h2>
      <dl className="medical-specs">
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
  const base = "../assets/medical-models/" + m.slug;
  const pdf = assets[base + ".pdf"];
  const preview =
    assets[base + ".png"] ?? assets[base + ".jpg"] ?? assets[base + ".jpeg"];
  const links = (Object.keys(linkLabels) as (keyof typeof linkLabels)[]).filter(
    (k) => m.links[k],
  );
  return (
    <article className="model-detail">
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
        <ChatLink profile={m} />
        {pdf && (
          <a
            className="button download-profile"
            href={pdf}
            download={m.slug + ".pdf"}
          >
            <FileDown />
            دانلود مشخصات کامل مدل
          </a>
        )}
      </header>
      {(m.description.fa || m.description.en) && (
        <section className="panel catalog-section">
          <h2>
            <BookOpen />
            معرفی مدل
          </h2>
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
        {preview && <CatalogPreview key={m.slug} name={m.name} src={preview} />}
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
          <h2>
            <ExternalLink />
            منابع و دسترسی‌ها
          </h2>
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
