import {
  ArrowLeft,
  Info,
  MessagesSquare,
  Database,
  Layers3,
  ChartColumnIncreasing,
  HeartPulse,
} from "lucide-react";

const features = [
  {
    title: "گفتگو با مدل‌های هوش مصنوعی",
    description:
      "گفتگوی تعاملی با مدل‌های زبانی تخصصی و دریافت پاسخ به سوالات پزشکی.",
    action: "شروع گفتگو",
    icon: MessagesSquare,
    href: "/chat",
  },
  {
    title: "معرفی مدل‌های زبانی پزشکی",
    description: "معرفی، مقایسه و بررسی قابلیت‌های مدل‌های زبانی تخصصی پزشکی.",
    action: "مشاهده مدل‌ها",
    icon: Layers3,
    href: "/medical-models",
  },
  {
    title: "داده‌های بنچمارک",
    description:
      "مشاهده و تحلیل مجموعه داده‌های ارزیابی و نتایج بنچمارک مدل‌ها.",
    action: "مشاهده داده‌ها",
    icon: Database,
  },
  {
    title: "ارزیابی",
    description: "ارزیابی عملکرد مدل‌ها بر اساس معیارهای استاندارد حوزه پزشکی.",
    action: "شروع ارزیابی",
    icon: ChartColumnIncreasing,
  },
];
export function HomePage({ notice }: { notice: (title: string) => void }) {
  return (
    <>
      <section className="hero">
        <span className="welcome-mark">
          <HeartPulse aria-hidden="true" />
        </span>
        <h1>مدل‌های هوش مصنوعی حوزه پزشکی</h1>
        <p>
          پلتفرمی جامع برای گفتگو، ارزیابی و مقایسه مدل‌های زبانی پیشرفته در
          حوزه پزشکی.
        </p>
      </section>
      <div className="feature-grid">
        {features.map((feature) => {
          const Icon = feature.icon;
          const body = (
            <>
              <span className="feature-title">
                <Icon />
                <strong>{feature.title}</strong>
              </span>
              <span className="feature-description">{feature.description}</span>
              <span className="feature-action">
                {feature.action}
                <ArrowLeft />
              </span>
            </>
          );
          return feature.href ? (
            <a
              className="panel feature-card"
              key={feature.title}
              href={feature.href}
            >
              {body}
            </a>
          ) : (
            <button
              className="panel feature-card"
              key={feature.title}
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
