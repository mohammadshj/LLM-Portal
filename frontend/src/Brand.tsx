declare const __PORTAL_BRAND__: typeof import("../public/brand/settings.json");
export const brand = __PORTAL_BRAND__;

export function Brand({
  variant = "sidebar",
}: {
  variant?: "sidebar" | "icon" | "login";
}) {
  const full = variant === "login";
  return (
    <div className={"brand brand-" + variant}>
      <span className="brand-image">
        <img
          className="light-logo"
          src={"/brand/" + (full ? brand.signature : brand.symbol)}
          alt={variant === "icon" ? brand.organization : ""}
        />
        <img
          className="dark-logo"
          src={"/brand/" + (full ? brand.signatureDark : brand.symbolDark)}
          alt={variant === "icon" ? brand.organization : ""}
        />
      </span>
      {variant !== "icon" && (
        <div>
          <strong dir="ltr">{brand.product}</strong>
          <small>{brand.organization}</small>
        </div>
      )}
    </div>
  );
}
