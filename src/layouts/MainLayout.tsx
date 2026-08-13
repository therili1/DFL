import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Bell, Search, UserRound, Wifi, WifiOff } from "lucide-react";
import { isTauri, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import Sidebar from "../components/Sidebar";
import AccountQuickPanel from "../components/AccountQuickPanel";
import Home from "../pages/Home";
import Instances from "../pages/Instances";
import Marketplace from "../pages/Marketplace";
import Downloads from "../pages/Downloads";
import Settings from "../pages/Settings";
import Accounts from "../pages/Accounts";
import Skins from "../pages/Skins";
import Logs from "../pages/Logs";
import ThemeMaker from "../pages/ThemeMaker";
import ThemeEditor from "../pages/ThemeEditor";
import AiHelper from "../pages/AiHelper";
import { useThemeStore } from "../stores/themeStore";
import { useThemeEngineStore } from "../stores/themeEngineStore";
import { ThemeEngineService } from "../services/theme/ThemeEngineService";
import { useAccountStore } from "../stores/accountStore";
import { useInstanceStore } from "../stores/InstanceStore";
import { useLogsStore } from "../stores/logsStore";
import { useAccentStore } from "../stores/accentStore";
import { useAiHelperStore } from "../stores/aiHelperStore";
import { resolveAvatarSrc } from "../services/accounts/OfflineAccount";
import ThemeTemplateRenderer from "../services/theme/ThemeTemplateRenderer";
import ThemeJsSandbox from "../services/theme/ThemeJsSandbox";
import { emitThemeAction } from "../services/theme/themeActionBus";
import type { ThemeAction } from "../services/theme/themeTemplateTokens";
import type { ThemeTemplateKey } from "../services/theme/ThemeEngineService";

// Every page is mounted ONCE, up front, and just hidden (display: none)
// while its tab isn't active -- switching tabs used to unmount/remount
// the page component via <Outlet/>, which wiped all of its local state
// (search filters, in-progress forms, scroll position, everything) on
// every switch. Keeping them all alive fixes that; the trade-off is that
// every page's own mount-time effects (initial data fetches etc.) fire
// once, up front, for all pages -- not lazily on first visit.
const PAGES: { path: string; key: string; element: ReactNode }[] = [
  { path: "/", key: "home", element: <Home /> },
  { path: "/instances", key: "instances", element: <Instances /> },
  { path: "/marketplace", key: "marketplace", element: <Marketplace /> },
  { path: "/downloads", key: "downloads", element: <Downloads /> },
  { path: "/theme-maker", key: "theme-maker", element: <ThemeMaker /> },
  { path: "/theme-editor", key: "theme-editor", element: <ThemeEditor /> },
  { path: "/ai-helper", key: "ai-helper", element: <AiHelper /> },
  { path: "/settings", key: "settings", element: <Settings /> },
  { path: "/accounts", key: "accounts", element: <Accounts /> },
  { path: "/skins", key: "skins", element: <Skins /> },
  { path: "/logs", key: "logs", element: <Logs /> },
];

// What shows on Discord ("Playing <this>") for each page, when no
// Minecraft instance is currently running -- see the presence effect in
// MainLayout below. Keys match PAGES' `key`.
const PAGE_PRESENCE: Record<string, string> = {
  home: "У лаунчері",
  instances: "Переглядає збірки",
  marketplace: "Переглядає маркетплейс",
  downloads: "Завантажує файли",
  "theme-maker": "Створює тему оформлення",
  "theme-editor": "Редагує тему оформлення",
  "ai-helper": "Спілкується з AI-помічником",
  settings: "У налаштуваннях",
  accounts: "Керує акаунтами",
  skins: "Обирає скін",
  logs: "Переглядає логи",
};

export default function MainLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const isDark = useThemeStore((state) => state.isDark);
  const selectedAccount = useAccountStore((state) => state.selectedAccount);
  const loadInstances = useInstanceStore((state) => state.loadInstances);
  const loadAccounts = useAccountStore((state) => state.loadAccounts);
  const applyAccent = useAccentStore((state) => state.apply);
  const activeTheme = useThemeEngineStore((state) => state.current);
  const loadCurrentTheme = useThemeEngineStore((state) => state.loadCurrent);
  const applyPageCss = useThemeEngineStore((state) => state.applyPageCss);
  const pageCssMap = useThemeEngineStore((state) => state.pageCssMap);
  const refreshAiHelper = useAiHelperStore((state) => state.refresh);
  const title = location.pathname === "/" ? "Home" : location.pathname.slice(1).replace("-", " ");
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [accountPanelOpen, setAccountPanelOpen] = useState(false);
  useEffect(() => { void loadInstances(); }, [loadInstances]);
  useEffect(() => { void loadAccounts(); }, [loadAccounts]);
  useEffect(() => { applyAccent(); }, [applyAccent]);
  useEffect(() => { void loadCurrentTheme(); }, [loadCurrentTheme]);
  useEffect(() => { void refreshAiHelper(); }, [refreshAiHelper]);
  // The topbar badge used to just say "Offline" unconditionally -- it never
  // actually checked connectivity. navigator.onLine + the online/offline
  // window events give a real (if OS-reported, not a live network probe)
  // answer and update live without a page reload.
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => { window.removeEventListener("online", goOnline); window.removeEventListener("offline", goOffline); };
  }, []);
  // "Hybrid CSS" mode: re-apply pages/<page>.css (plus the always-on
  // sidebar.css/topbar.css) every time the route changes. pageCssMap is a
  // dependency too so switching themes (which reloads the map) re-applies
  // immediately instead of waiting for the next navigation.
  useEffect(() => {
    const pageKey = location.pathname === "/" ? "home" : location.pathname.slice(1);
    applyPageCss(pageKey);
  }, [location.pathname, applyPageCss, pageCssMap]);
  useEffect(() => {
    if (!PAGES.some((page) => page.path === location.pathname)) navigate("/", { replace: true });
  }, [location.pathname, navigate]);

  // Theme Engine 1.0 Preview: the single place that turns a whitelisted
  // theme data-action (from HTML templates or theme.js) into a real app
  // effect. Instance-specific actions (launch/rename/...) are handed off
  // to Instances.tsx's own already-vetted handlers via themeActionBus --
  // this function itself only ever does navigation, opening the account
  // panel, activating a theme, or opening an http(s) URL.
  const handleThemeAction = (action: ThemeAction, params: Record<string, string>) => {
    switch (action) {
      case "navigate": {
        const target = PAGES.find((page) => page.key === params.page);
        if (target) navigate(target.path);
        return;
      }
      case "toggle_account_panel":
        setAccountPanelOpen((open) => !open);
        return;
      case "activate_theme":
        if (params.themeId) void useThemeEngineStore.getState().activateTheme(params.themeId);
        return;
      case "open_url":
        if (params.url) void ThemeEngineService.openUrl(params.url);
        return;
      default:
        // launch / launch_with / open_folder / rename / delete /
        // duplicate / edit / view / install_mod / install_modpack --
        // each page that cares subscribes to these directly.
        emitThemeAction(action, params);
    }
  };
  useEffect(() => {
    if (!isTauri()) return;
    const unlistenLog = listen<{ pid: number; stream: "stdout" | "stderr"; line: string }>("minecraft-log", (event) => {
      useLogsStore.getState().appendLine(event.payload.pid, event.payload.stream, event.payload.line);
    });
    const unlistenExit = listen<{ pid: number; code: number | null }>("minecraft-exit", (event) => {
      useLogsStore.getState().endSession(event.payload.pid, event.payload.code);
    });
    return () => { void unlistenLog.then((dispose) => dispose()); void unlistenExit.then((dispose) => dispose()); };
  }, []);
  // Discord Rich Presence: while any instance is actually running, that
  // takes priority ("Playing <build name>") over whatever page is open --
  // the launch itself already sets this immediately on the Rust side
  // (see launch_instance_impl), this effect just keeps it in sync as
  // sessions start/end and re-asserts it on every render of this
  // dependency list so a Rust-side auto-clear on exit can't leave a stale
  // page state showing. Otherwise it reflects the current page (and, on
  // the theme editor/maker, which theme is active).
  const logSessions = useLogsStore((state) => state.sessions);
  const activeThemeName = activeTheme?.name;
  useEffect(() => {
    if (!isTauri()) return;
    const running = Object.values(logSessions).find((session) => session.status === "running");
    if (running) {
      void invoke("discord_presence_update", { details: `Грає у ${running.instanceName}`, state: `Minecraft ${running.version}` }).catch(() => {});
      return;
    }
    const pageKey = location.pathname === "/" ? "home" : location.pathname.slice(1);
    const details = pageKey === "theme-editor" && activeThemeName ? `Редагує тему «${activeThemeName}»` : (PAGE_PRESENCE[pageKey] ?? "У лаунчері");
    void invoke("discord_presence_update", { details, state: "Dream Future Launcher" }).catch(() => {});
  }, [location.pathname, logSessions, activeThemeName]);
  // "left" is the default layout (no modifier class needed -- matches the
  // original, unmodified CSS). Only top/bottom/right get an explicit class.
  const sidebarPosition = activeTheme?.sidebarPosition ?? "left";
  const positionClass = sidebarPosition !== "left" ? ` app-shell--${sidebarPosition}` : "";
  const backgroundPath = activeTheme?.backgroundPath ?? null;
  const backgroundIsVideo = backgroundPath ? ["mp4", "webm"].includes(backgroundPath.split(".").pop()?.toLowerCase() ?? "") : false;
  const backgroundSrc = backgroundPath ? convertFileSrc(backgroundPath) : null;
  const globalTokens = { username: selectedAccount?.username ?? "Guest", page_title: title };

  const sidebarRegion = (
    <ThemeTemplateRenderer templateKey="sidebar" tokens={globalTokens} onAction={handleThemeAction} fallback={<Sidebar />} />
  );
  const topbarRegion = (
    <ThemeTemplateRenderer templateKey="topbar" tokens={globalTokens} onAction={handleThemeAction} fallback={
      <header className="topbar">
          <div className="breadcrumb"><span>Dream Future Launcher</span><b>/</b><strong>{title}</strong></div>
        <div className="topbar-actions">
          <button className={`offline-button${isOnline ? " online" : ""}`} title={isOnline ? "Online" : "No network connection detected"}>
            {isOnline ? <Wifi size={14} /> : <WifiOff size={14} />} {isOnline ? "Online" : "Offline"}
          </button>
          <button className="icon-button" aria-label="Search"><Search size={17} /></button>
          <button className="icon-button" aria-label="Notifications"><Bell size={17} /><i /></button>
          <div className="profile" role="button" tabIndex={0} style={{ cursor: "pointer" }} onClick={() => setAccountPanelOpen(true)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setAccountPanelOpen(true); }}>{resolveAvatarSrc(selectedAccount?.skinPath) ? <img className="profile-avatar-image" src={resolveAvatarSrc(selectedAccount?.skinPath)} alt="" /> : <div className="avatar"><UserRound size={15} /></div>}<span>{selectedAccount?.username ?? "Guest profile"}</span></div>
        </div>
      </header>
    } />
  );
  const contentRegion = (
    <div className="page-content">
      {PAGES.map((page) => (
        <div key={page.key} style={{ display: location.pathname === page.path ? "contents" : "none" }}>
          <ThemeTemplateRenderer
            templateKey={`page:${page.key}` as ThemeTemplateKey}
            tokens={globalTokens}
            onAction={handleThemeAction}
            slots={{ content: page.element }}
            fallback={page.element}
          />
        </div>
      ))}
    </div>
  );

  return (
    <div className={`app-shell ${isDark ? "theme-dark" : "theme-light"}${positionClass}${backgroundSrc ? " app-shell--themed-bg" : ""}`}>
      {backgroundSrc && (backgroundIsVideo
        ? <video className="app-shell-background" src={backgroundSrc} autoPlay loop muted playsInline />
        : <img className="app-shell-background" src={backgroundSrc} alt="" />)}
      <ThemeJsSandbox onAction={handleThemeAction} />
      {accountPanelOpen && <AccountQuickPanel onClose={() => setAccountPanelOpen(false)} />}
      <ThemeTemplateRenderer
        templateKey="layout"
        tokens={globalTokens}
        onAction={handleThemeAction}
        slots={{ sidebar: sidebarRegion, topbar: topbarRegion, content: contentRegion }}
        fallback={
          <>
            {sidebarRegion}
            <main className="main-area">
              {topbarRegion}
              {contentRegion}
            </main>
          </>
        }
      />
    </div>
  );
}
