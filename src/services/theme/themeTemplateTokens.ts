// Token substitution for theme HTML templates ({{username}} etc.) and the
// whitelist of data-action values a template is allowed to use. Kept
// separate from sanitizeThemeHtml.ts so the "what data can a theme see"
// and "what HTML can a theme contain" concerns don't get tangled together.

/** Every data-action a theme's HTML/JS can trigger. This list is the
 *  actual security boundary for actions (not just documentation) --
 *  ThemeTemplateRenderer and the theme.js bridge both reject anything
 *  not in here before it ever reaches a store/Tauri call. */
export const ALLOWED_THEME_ACTIONS = [
  "navigate", "launch", "launch_with", "open_folder", "rename", "delete",
  "duplicate", "edit", "view", "install_mod", "install_modpack", "open_url",
  "activate_theme", "toggle_account_panel",
] as const;

export type ThemeAction = (typeof ALLOWED_THEME_ACTIONS)[number];

export function isAllowedThemeAction(value: string): value is ThemeAction {
  return (ALLOWED_THEME_ACTIONS as readonly string[]).includes(value);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Replaces every {{token}} in a raw (not-yet-sanitized) template string
 *  with its HTML-escaped value. Escaping happens before parsing/insertion
 *  so a token value (e.g. a username) can never itself smuggle in markup
 *  -- it always ends up as inert text, even inside an attribute. Unknown
 *  tokens are left as-is (visibly, so a theme author notices a typo)
 *  rather than silently becoming empty. */
export function substituteTokens(rawHtml: string, tokens: Record<string, string>): string {
  return rawHtml.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    if (!(key in tokens)) return match;
    return escapeHtml(tokens[key]);
  });
}

/** Reads every data-* attribute off an element into a plain params object
 *  (minus data-action itself), for handing to an action handler. */
export function readActionParams(el: HTMLElement): Record<string, string> {
  const params: Record<string, string> = {};
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith("data-") && attr.name !== "data-action") {
      const key = attr.name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      params[key] = attr.value;
    }
  }
  return params;
}
