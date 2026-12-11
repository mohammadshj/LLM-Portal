import {
  ArrowLeft,
  Info,
  MessagesSquare,
  Database,
  Layers3,
  ChartColumnIncreasing,
  Dna,
  HeartPulse,
} from "lucide-react";

const features = [
  {
    title: "داده‌های بنچمارک",
    description:
      "مشاهده و تحلیل مجموعه داده‌های ارزیابی و نتایج بنچمارک مدل‌ها.",
    action: "مشاهده داده‌ها",
    art: "benchmark",
    icon: Database,
  },
  {
    title: "گفتگو با مدل‌های هوش مصنوعی",
    description:
      "گفتگوی تعاملی با مدل‌های زبانی تخصصی و دریافت پاسخ به سوالات پزشکی.",
    action: "شروع گفتگو",
    art: "chat",
    icon: MessagesSquare,
    href: "/chat",
  },
  {
    title: "ارزیابی",
    description: "ارزیابی عملکرد مدل‌ها بر اساس معیارهای استاندارد حوزه پزشکی.",
    action: "شروع ارزیابی",
    art: "evaluation",
    icon: ChartColumnIncreasing,
  },
  {
    title: "معرفی مدل‌های زبانی پزشکی",
    description: "معرفی، مقایسه و بررسی قابلیت‌های مدل‌های زبانی تخصصی پزشکی.",
    action: "مشاهده مدل‌ها",
    art: "models",
    icon: Layers3,
    href: "/medical-models",
  },
];
export function HomePage({ notice }: { notice: (title: string) => void }) {
  return (
    <>
      <section className="portal-hero">
        <div className="hero-text">
          <h1>
            مدل‌های هوش مصنوعی <em>حوزه پزشکی</em>
          </h1>
          <p>
            پلتفرمی جامع برای گفتگو، ارزیابی و مقایسه مدل‌های زبانی پیشرفته در
            حوزه پزشکی.
          </p>
        </div>
        <div className="hero-art" aria-hidden="true">
          <img src="/medical/art/physician.webp" alt="" />
          <span className="float-icon dna">
            <Dna />
          </span>
          <span className="float-icon heart">
            <HeartPulse />
          </span>
        </div>
      </section>
      <div className="feature-grid">
        {features.map((feature) => {
          const Icon = feature.icon;
          const body = (
            <>
              <img
                className="feature-art"
                src={"/medical/art/" + feature.art + ".webp"}
                alt=""
              />
              <span className="feature-content">
                <span className="feature-icon">
                  <Icon />
                </span>
                <strong>{feature.title}</strong>
                <span className="feature-description">
                  {feature.description}
                </span>
                <span className="portal-cta">
                  {feature.action}
                  <ArrowLeft />
                </span>
              </span>
            </>
          );
          return feature.href ? (
            <a className="feature-card" key={feature.art} href={feature.href}>
              {body}
            </a>
          ) : (
            <button
              className="feature-card"
              key={feature.art}
              onClick={() => notice(feature.title)}
            >
              {body}
            </button>
          );
        })}
      </div>
      <p className="portal-hint">
        <Info />
        برای مشاهده اطلاعات بیشتر درباره هر بخش، روی کارت مربوطه کلیک کنید.
      </p>
    </>
  );
}
