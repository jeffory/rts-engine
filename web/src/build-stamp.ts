/** A small note on the screen that says which version of the game this is. */

/** When the site was built, or nothing on a development server. See `vite.config.ts`. */
declare const __BUILT__: string;

export function describeBuild(built: string, locale?: string, timeZone?: string): string {
  if (!built) return "Development version";
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone && { timeZone }),
  });
  return `Built ${format.format(new Date(built))}`;
}

export function showBuildStamp(): void {
  const stamp = document.createElement("p");
  stamp.id = "built";
  stamp.textContent = describeBuild(__BUILT__);
  document.body.append(stamp);
}
