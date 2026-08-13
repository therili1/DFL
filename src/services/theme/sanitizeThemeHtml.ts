// Sanitizes a theme-authored HTML template before it is ever inserted into
// the app's real DOM (see ThemeTemplateRenderer.tsx). This is the one place
// that decides what a theme's HTML is allowed to contain -- everything
// downstream (renderer, action bridge) trusts that whatever comes out of
// here is inert markup: no script execution, no event handlers, no
// navigation, no network beacons.
//
// Deliberately implemented with the browser's own DOMParser instead of a
// regex/string pass (regexes can't reliably parse HTML) and without pulling
// in a third-party sanitizer library, to keep the trust surface small and
// auditable in one file.

const FORBIDDEN_TAGS = new Set([
  "script", "iframe", "object", "embed", "link", "meta", "base",
  "style", "frame", "frameset", "applet", "portal", "template",
]);

// Anything not in this list is stripped from every element. Kept
// deliberately close to "what a theme actually needs to lay out a UI"
// rather than the full HTML spec.
const ALLOWED_TAGS = new Set([
  "div", "span", "section", "header", "footer", "nav", "main", "aside",
  "article", "h1", "h2", "h3", "h4", "h5", "h6", "p", "ul", "ol", "li",
  "a", "button", "img", "video", "audio", "source", "svg", "path", "g",
  "rect", "circle", "line", "polygon", "polyline", "defs", "linearGradient",
  "stop", "b", "i", "em", "strong", "small", "br", "hr", "label", "input",
  "select", "option", "textarea", "table", "thead", "tbody", "tr", "td",
  "th", "figure", "figcaption", "progress", "mark", "time", "code", "pre",
  "blockquote", "form",
]);

// Global attribute allow-list, plus per-tag additions below. No on*
// handler is ever allowed, on any tag, under any name.
const GLOBAL_ATTRS = new Set(["class", "id", "title", "role", "tabindex", "aria-label", "aria-hidden"]);
const TAG_ATTRS: Record<string, string[]> = {
  a: ["href", "target", "rel"],
  img: ["src", "alt", "width", "height"],
  video: ["src", "autoplay", "loop", "muted", "playsinline", "controls", "poster"],
  audio: ["src", "autoplay", "loop", "muted", "controls"],
  source: ["src", "type"],
  input: ["type", "placeholder", "value", "disabled", "readonly", "min", "max", "step"],
  select: ["disabled"],
  option: ["value", "selected"],
  label: ["for"],
  svg: ["viewbox", "width", "height", "fill", "xmlns"],
  path: ["d", "fill", "stroke", "stroke-width"],
  rect: ["x", "y", "width", "height", "rx", "ry", "fill"],
  circle: ["cx", "cy", "r", "fill"],
  line: ["x1", "y1", "x2", "y2", "stroke"],
  progress: ["value", "max"],
  time: ["datetime"],
  form: [],
};
// data-* and data-slot / data-action / data-action-* are always allowed
// (checked separately below, not via TAG_ATTRS) since every tag can carry
// them.

function isRemoteUrl(value: string): boolean {
  const trimmed = value.trim().toLowerCase();
  return trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("//");
}

function isDangerousUrl(value: string): boolean {
  const trimmed = value.trim().toLowerCase().replace(/[\s\u0000-\u001f]/g, "");
  return trimmed.startsWith("javascript:") || trimmed.startsWith("vbscript:") || trimmed.startsWith("data:text/html");
}

function sanitizeElement(el: Element) {
  const tag = el.tagName.toLowerCase();
  if (FORBIDDEN_TAGS.has(tag) || !ALLOWED_TAGS.has(tag)) {
    el.remove();
    return;
  }
  // Forms never submit anywhere theme-controlled -- neutralize action/
  // method entirely; data-action buttons inside still work via delegation.
  if (tag === "form") { el.removeAttribute("action"); el.removeAttribute("method"); }

  const allowedForTag = TAG_ATTRS[tag] ?? [];
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    if (name.startsWith("on")) { el.removeAttribute(attr.name); continue; }
    if (name === "style") { el.removeAttribute(attr.name); continue; } // styling comes from the theme's CSS files, not inline
    const isDataAttr = name.startsWith("data-");
    const isAllowed = GLOBAL_ATTRS.has(name) || allowedForTag.includes(name) || isDataAttr;
    if (!isAllowed) { el.removeAttribute(attr.name); continue; }
    if ((name === "href" || name === "src" || name === "poster") && isDangerousUrl(attr.value)) {
      el.removeAttribute(attr.name);
      continue;
    }
    // Same beaconing concern as sanitize_custom_css on the Rust side:
    // strip remote media/link sources so a template can't phone home on
    // every render. Theme-bundled assets are referenced relatively or as
    // data: URIs, both left untouched.
    if ((name === "src" || name === "poster") && isRemoteUrl(attr.value)) {
      el.removeAttribute(attr.name);
      continue;
    }
    if (name === "href" && tag === "a") {
      // External links are allowed but forced to open via the OS browser
      // path (open_url data-action should be preferred by themes; this is
      // just a safety net) rather than navigating the app's own webview.
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  }
  for (const child of Array.from(el.children)) sanitizeElement(child);
}

/** Sanitizes a theme's raw HTML template string into markup that is safe
 *  to insert via dangerouslySetInnerHTML. Never throws -- a template that
 *  fails to parse just comes back empty, and the caller falls back to the
 *  normal React UI. */
export function sanitizeThemeHtml(rawHtml: string): string {
  try {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    // Anything the parser hoisted into <head> (e.g. a stray <title>/<meta>
    // a theme author pasted from a full HTML file) is dropped entirely --
    // only <body>'s content is ever used.
    const body = doc.body;
    for (const child of Array.from(body.children)) sanitizeElement(child);
    return body.innerHTML;
  } catch {
    return "";
  }
}
