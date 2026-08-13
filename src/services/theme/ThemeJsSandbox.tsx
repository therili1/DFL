import { useEffect, useRef } from "react";
import { useThemeEngineStore } from "../../stores/themeEngineStore";
import { useInstanceStore } from "../../stores/InstanceStore";
import { useAccountStore } from "../../stores/accountStore";
import { isAllowedThemeAction, type ThemeAction } from "./themeTemplateTokens";

// theme.js never runs in the app's own window -- it's given only to this
// iframe, which has `sandbox="allow-scripts"` and nothing else: no
// allow-same-origin (so it can't reach the parent DOM/localStorage even by
// accident), no allow-forms/allow-popups/allow-top-navigation. The only
// channel in or out is postMessage, and only messages matching the shapes
// below are ever acted on -- everything else is dropped.
//
// Inside the iframe we inject a tiny `launcher` global (see BRIDGE_SHIM
// below) so a theme author writes `launcher.getInstances()` instead of
// raw postMessage plumbing, but that shim itself can only ever produce
// the whitelisted message shapes -- there is no escape hatch to arbitrary
// postMessage payloads, and definitely no `invoke()` of any kind exposed.

const BRIDGE_SHIM = `
window.launcher = (function () {
  let nextId = 1;
  const pending = new Map();
  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || msg.source !== "dfl-launcher-bridge" || msg.type !== "response") return;
    const resolver = pending.get(msg.id);
    if (!resolver) return;
    pending.delete(msg.id);
    resolver(msg.payload);
  });
  function call(method, args) {
    return new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      window.parent.postMessage({ source: "dfl-theme-js", type: "call", id, method, args: args || {} }, "*");
    });
  }
  return {
    getInstances: () => call("getInstances"),
    getSettings: () => call("getSettings"),
    launchInstance: (id) => call("launchInstance", { id }),
    openFolder: (id) => call("openFolder", { id }),
    renameInstance: (id, name) => call("renameInstance", { id, name }),
    navigate: (page) => call("navigate", { page }),
    onInstancesChanged: (cb) => { window.__dflOnInstancesChanged = cb; },
  };
})();
window.addEventListener("error", function (e) { try { window.parent.postMessage({ source: "dfl-theme-js", type: "error", message: String(e.message || e) }, "*"); } catch (err) {} });
`;

type BridgeCall = { source: "dfl-theme-js"; type: "call"; id: number; method: string; args: Record<string, unknown> };
type BridgeError = { source: "dfl-theme-js"; type: "error"; message: string };

function isBridgeCall(data: unknown): data is BridgeCall {
  return !!data && typeof data === "object" && (data as { source?: string }).source === "dfl-theme-js" && (data as { type?: string }).type === "call";
}
function isBridgeError(data: unknown): data is BridgeError {
  return !!data && typeof data === "object" && (data as { source?: string }).source === "dfl-theme-js" && (data as { type?: string }).type === "error";
}

// Every method a theme's JS can call, and exactly what launcher data/action
// it's allowed to trigger. This map IS the security boundary -- there is
// no generic passthrough to any store or Tauri command here.
function buildMethodHandlers(onAction: (action: ThemeAction, params: Record<string, string>) => void) {
  return {
    getInstances: async () => useInstanceStore.getState().instances.map((i) => ({ name: i.name, minecraftVersion: i.minecraftVersion, loader: i.loader })),
    getSettings: async () => ({ username: useAccountStore.getState().selectedAccount?.username ?? null }),
    launchInstance: async (args: Record<string, unknown>) => { onAction("launch", { id: String(args.id ?? "") }); return { ok: true }; },
    openFolder: async (args: Record<string, unknown>) => { onAction("open_folder", { id: String(args.id ?? "") }); return { ok: true }; },
    renameInstance: async (args: Record<string, unknown>) => { onAction("rename", { id: String(args.id ?? ""), name: String(args.name ?? "") }); return { ok: true }; },
    navigate: async (args: Record<string, unknown>) => {
      const page = String(args.page ?? "");
      if (isAllowedThemeAction("navigate")) onAction("navigate", { page });
      return { ok: true };
    },
  } as Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
}

export default function ThemeJsSandbox({ onAction }: { onAction: (action: ThemeAction, params: Record<string, string>) => void }) {
  const activeTheme = useThemeEngineStore((state) => state.current);
  const getThemeJs = useThemeEngineStore((state) => state.getThemeJs);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const themeId = activeTheme?.id;
  const hasThemeJs = !!activeTheme?.hasThemeJs;

  useEffect(() => {
    if (!themeId || !hasThemeJs) return;
    let cancelled = false;
    getThemeJs(themeId).then((js) => {
      if (cancelled || !js || !iframeRef.current) return;
      const doc = `<!doctype html><html><head></head><body><script>${BRIDGE_SHIM}<\/script><script>${js}<\/script></body></html>`;
      iframeRef.current.srcdoc = doc;
    });
    return () => { cancelled = true; };
  }, [themeId, hasThemeJs, getThemeJs]);

  useEffect(() => {
    const handlers = buildMethodHandlers(onAction);
    const listener = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return; // only our own sandbox iframe
      const data = event.data as unknown;
      if (isBridgeError(data)) { console.warn("[theme.js]", data.message); return; }
      if (!isBridgeCall(data)) return;
      const handler = handlers[data.method];
      if (!handler) return; // unknown method -- silently dropped, never forwarded anywhere
      handler(data.args)
        .then((payload) => {
          iframeRef.current?.contentWindow?.postMessage({ source: "dfl-launcher-bridge", type: "response", id: data.id, payload }, "*");
        })
        .catch(() => {});
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [onAction]);

  if (!hasThemeJs) return null;
  return (
    <iframe
      ref={iframeRef}
      title="theme-js-sandbox"
      sandbox="allow-scripts"
      style={{ display: "none", width: 0, height: 0, border: "none" }}
    />
  );
}
