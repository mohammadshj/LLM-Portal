// The empty key is the overview. Unknown settings paths stay behind the same guard.
export function adminSection(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/providers") return "providers";
  if (path === "/settings") return "";
  return path.startsWith("/settings/") ? path.slice("/settings/".length) : null;
}
