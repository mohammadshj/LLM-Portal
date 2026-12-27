import { Brand, brand } from "../Brand";

const informationLinks = ["راهنما", "درباره ما", "تماس با ما"];

export function GlobalFooter({
  notice,
  compact = false,
}: {
  notice: (title: string) => void;
  compact?: boolean;
}) {
  return (
    <footer className={compact ? "chat-footer" : "global-footer"}>
      {!compact && (
        <div>
          <Brand />
          <p>آشنایی با مدل‌های زبانی پزشکی و گفتگو با هوش مصنوعی</p>
        </div>
      )}
      <nav className="footer-links" aria-label="پیوندهای پورتال">
        {!compact && (
          <>
            <a href="/chat">گفتگو</a>
            <a href="/medical-models">کاتالوگ مدل‌ها</a>
          </>
        )}
        {informationLinks.map((title) => (
          <button type="button" key={title} onClick={() => notice(title)}>
            {title}
          </button>
        ))}
      </nav>
      {!compact && (
        <small>© تمامی حقوق برای {brand.organization} محفوظ است.</small>
      )}
    </footer>
  );
}
