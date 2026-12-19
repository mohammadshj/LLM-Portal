export function stored(key: string) {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}
export function persist(key: string, value: boolean) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* Session only. */
  }
}
