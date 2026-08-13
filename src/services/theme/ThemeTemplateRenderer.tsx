import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useThemeEngineStore } from "../../stores/themeEngineStore";
import type { ThemeTemplateKey } from "./ThemeEngineService";
import { sanitizeThemeHtml } from "./sanitizeThemeHtml";
import { substituteTokens, readActionParams, isAllowedThemeAction, type ThemeAction } from "./themeTemplateTokens";

type Props = {
  templateKey: ThemeTemplateKey;
  /** {{token}} -> value. Values are HTML-escaped before substitution. */
  tokens?: Record<string, string>;
  /** data-slot="key" elements in the template get this ReactNode portaled
   *  into them. A template that omits a slot just doesn't get that piece
   *  -- nothing breaks. */
  slots?: Record<string, ReactNode>;
  /** Called when the user activates a data-action element. Only ever
   *  called with a value from ALLOWED_THEME_ACTIONS -- anything else is
   *  silently ignored before it reaches here. */
  onAction?: (action: ThemeAction, params: Record<string, string>) => void;
  /** The normal React UI for this slot -- used verbatim when the active
   *  theme has no template for templateKey, and as a safe landing spot
   *  if rendering the template throws for any reason. */
  fallback: ReactNode;
  className?: string;
};

/** Renders one theme HTML template (layout/sidebar/topbar/page) in place
 *  of the normal React UI, or the normal React UI itself when the theme
 *  doesn't supply that template. A broken template (bad markup, a slot
 *  the sanitizer stripped down to nothing) never crashes the app -- worst
 *  case it silently falls back to `fallback` and a console warning. */
export default function ThemeTemplateRenderer({ templateKey, tokens, slots, onAction, fallback, className }: Props) {
  const activeTheme = useThemeEngineStore((state) => state.current);
  const getTemplate = useThemeEngineStore((state) => state.getTemplate);
  const themeId = activeTheme?.id;
  const hasTemplate = !!themeId && (activeTheme?.templateKeys ?? []).includes(templateKey);
  const [rawHtml, setRawHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [slotHosts, setSlotHosts] = useState<Record<string, HTMLElement>>({});

  useEffect(() => {
    setFailed(false);
    if (!themeId || !hasTemplate) { setRawHtml(null); return; }
    let cancelled = false;
    getTemplate(themeId, templateKey)
      .then((html) => { if (!cancelled) setRawHtml(html); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [themeId, hasTemplate, templateKey, getTemplate]);

  const sanitized = useMemo(() => {
    if (!rawHtml) return null;
    try {
      const withTokens = substituteTokens(rawHtml, tokens ?? {});
      const clean = sanitizeThemeHtml(withTokens);
      return clean.trim() ? clean : null;
    } catch {
      return null;
    }
  }, [rawHtml, tokens]);

  // After the sanitized HTML lands in the real DOM, find every
  // data-slot="x" element so slot content can be portaled into it, and
  // wire up one delegated click listener for data-action buttons.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !sanitized) { setSlotHosts({}); return; }
    const found: Record<string, HTMLElement> = {};
    container.querySelectorAll<HTMLElement>("[data-slot]").forEach((el) => {
      const key = el.getAttribute("data-slot");
      if (key) found[key] = el;
    });
    setSlotHosts(found);

    const handleClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const actionEl = target?.closest<HTMLElement>("[data-action]");
      if (!actionEl || !container.contains(actionEl)) return;
      const action = actionEl.getAttribute("data-action") ?? "";
      if (!isAllowedThemeAction(action)) return; // not in the whitelist -- inert
      event.preventDefault();
      onAction?.(action, readActionParams(actionEl));
    };
    container.addEventListener("click", handleClick);
    return () => container.removeEventListener("click", handleClick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sanitized]);

  if (!hasTemplate || failed || !sanitized) return <>{fallback}</>;

  return (
    <div ref={containerRef} className={className} data-theme-template={templateKey} style={{ display: "contents" }}>
      <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: sanitized }} />
      {slots && Object.entries(slots).map(([key, node]) => {
        const host = slotHosts[key];
        return host ? createPortal(node, host, key) : null;
      })}
    </div>
  );
}
