import {
  ArrowLeft,
  BookOpenText,
  Layers3,
  MessagesSquare,
  HeartPulse,
  CirclePlus,
  ShieldCheck,
  Activity,
  ArrowUp,
  Cpu,
  Stethoscope,
} from "lucide-react";
import { models } from "../catalog/data";
import { ModelCard } from "../catalog/CatalogPage";
import { NeuralWave, TileArt } from "../MedicalArt";

const features = [
  {
    title: "گفتگو با مدل‌ها",
    text: "مدل را انتخاب کنید و پاسخ را هم‌زمان با تولید آن بخوانید.",
    href: "/chat",
    icon: MessagesSquare,
  },
  {
    title: "کاتالوگ مدل‌های پزشکی",
    text: "مدل‌ها را بر اساس کاربرد، نوع دسترسی و سال انتشار پیدا کنید.",
    href: "/medical-models",
    icon: Layers3,
  },
  {
    title: "شناسنامه و منابع علمی",
    text: "با معماری، محدودیت‌ها و منابع علمی مدل Meditron آشنا شوید.",
    href: "/medical-models/meditron",
    icon: BookOpenText,
  },
];
const selected = models.filter((m) =>
  ["meditron", "med-gemini", "biogpt"].includes(m.slug),
);

export function HomePage() {
  return (
    <>
      <section className="medical-hero panel">
        <div className="hero-copy">
          <span className="kicker">
            <HeartPulse /> پورتال هوش مصنوعی پزشکی
          </span>
          <h1>
            نسل جدید هوش مصنوعی
            <br />
            <em>در خدمت پزشکی</em>
          </h1>
          <p>
            مدل‌های زبانی پزشکی را کشف کنید، قابلیت‌های آن‌ها را بشناسید و در یک
            محیط یکپارچه با مدل‌های هوش مصنوعی گفتگو کنید.
          </p>
          <div className="hero-actions">
            <a className="button primary" href="/chat">
              <MessagesSquare /> شروع گفتگو <ArrowLeft />
            </a>
            <a className="button" href="/medical-models">
              <Layers3 /> کاوش مدل‌های زبانی
            </a>
          </div>
        </div>
        <div className="hero-media" aria-hidden="true">
          <img
            alt=""
            src="/medical/art/neuro.webp"
            width="1260"
            height="840"
            fetchPriority="high"
          />
          <div className="glass-trace">
            <HeartPulse />
            <svg viewBox="0 0 106 40">
              <path
                d="M0 22H22L28 16 34 31 44 4 52 36 61 18 68 22H106"
                fill="none"
                stroke="currentColor"
              />
            </svg>
          </div>
          <CirclePlus className="med-plus" />
        </div>
        <NeuralWave />
      </section>
      <section aria-label="امکانات پورتال" className="feature-grid">
        {features.map(({ title, text, href, icon }) => (
          <a key={title} className="panel feature-card" href={href}>
            <TileArt icon={icon} />
            <div>
              <h2>{title}</h2>
              <p>{text}</p>
            </div>
            <ArrowLeft />
          </a>
        ))}
      </section>
      <section className="featured">
        <div className="section-head">
          <h2>
            <Stethoscope />
            مدل‌های منتخب پزشکی
          </h2>
          <a href="/medical-models">
            مشاهدهٔ همه <ArrowLeft />
          </a>
        </div>
        <div className="model-grid">
          {selected.map((m) => (
            <ModelCard model={m} query="" key={m.id} />
          ))}
        </div>
      </section>
      <section className="tour panel">
        <div>
          <span className="kicker">
            <Activity /> فضای گفتگو
          </span>
          <h2>از یک پرسش تا مطالعهٔ بیشتر</h2>
          <p>
            متنی را خلاصه کنید یا برای روشن‌تر شدن یک اصطلاح علمی، پرسش بعدی را
            در همان گفتگو بنویسید. با سنجاق کردن گفتگو، دوباره به آن برگردید.
          </p>
          <a className="button primary" href="/chat">
            ورود به محیط گفتگو <ArrowLeft />
          </a>
        </div>
        <div className="preview" aria-label="نمونهٔ نمایشی گفتگو">
          <strong>
            <MessagesSquare /> نمونهٔ نمایشی گفتگو
          </strong>
          <p>تفاوت مرور نظام‌مند و فراتحلیل چیست؟</p>
          <div>
            <Cpu />
            <p>
              مرور نظام‌مند شواهد را با روشی مشخص گردآوری و بررسی می‌کند.
              فراتحلیل نتایج عددی مطالعات سازگار را با روش‌های آماری ترکیب
              می‌کند.
            </p>
          </div>
          <span>
            پیام خود را بنویسید… <ArrowUp />
          </span>
        </div>
        <NeuralWave />
      </section>
      <section className="purpose">
        <ShieldCheck />
        <div>
          <h2>برای مطالعه و پژوهش پزشکی</h2>
          <p>
            پورتال، شناسنامه و منابع علمی مدل‌ها را در کنار ابزار گفتگو قرار
            می‌دهد. پاسخ مدل ممکن است خطا داشته باشد و جایگزین نظر پزشک نیست. از
            وارد کردن اطلاعات شناسایی بیماران خودداری کنید.
          </p>
        </div>
      </section>
    </>
  );
}
