import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Bell, Download, Search, Sparkles, Terminal, UserRound, Wifi, WifiOff } from "lucide-react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getInstanceSettings, renderPresenceText } from "../services/instance/instanceSettings";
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
import AiHelper from "../pages/AiHelper";
import { useThemeStore } from "../stores/themeStore";
import { useAccountStore } from "../stores/accountStore";
import { useInstanceStore } from "../stores/InstanceStore";
import { useLogsStore } from "../stores/logsStore";
import { useAccentStore } from "../stores/accentStore";
import { useAiHelperStore } from "../stores/aiHelperStore";
import { resolveAvatarSrc } from "../services/accounts/OfflineAccount";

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
  const refreshAiHelper = useAiHelperStore((state) => state.refresh);
  const aiHelperVisible = useAiHelperStore((state) => state.visible);
  // All pages share one scroll container; without this, opening a page
  // while another was scrolled left its title hidden under the top bar.
  const pageScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { pageScrollRef.current?.scrollTo({ top: 0 }); }, [location.pathname]);
  const title = location.pathname === "/" ? "Home" : location.pathname.slice(1).replace("-", " ");
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [accountPanelOpen, setAccountPanelOpen] = useState(false);
  useEffect(() => { void loadInstances(); }, [loadInstances]);
  useEffect(() => { void loadAccounts(); }, [loadAccounts]);
  useEffect(() => { applyAccent(); }, [applyAccent]);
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
  useEffect(() => {
    if (!PAGES.some((page) => page.path === location.pathname)) navigate("/", { replace: true });
  }, [location.pathname, navigate]);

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
  const instancesForPresence = useInstanceStore((state) => state.instances);
  useEffect(() => {
    if (!isTauri()) return;
    const running = Object.values(logSessions).find((session) => session.status === "running");
    if (running) {
      // Per-instance custom status (instance Settings tab).
      const custom = getInstanceSettings(running.instanceName);
      if (!custom.discordEnabled) { void invoke("discord_presence_clear").catch(() => {}); return; }
      const known = instancesForPresence.find((item) => item.name === running.instanceName);
      const values = { instance: running.instanceName, version: running.version, loader: known?.loader ?? "", player: selectedAccount?.username ?? "" };
      const details = custom.discordDetails.trim() ? renderPresenceText(custom.discordDetails, values) : `Грає у ${running.instanceName}`;
      const stateLine = custom.discordState.trim() ? renderPresenceText(custom.discordState, values) : `Minecraft ${running.version}`;
      void invoke("discord_presence_update", { details, state: stateLine }).catch(() => {});
      return;
    }
    const pageKey = location.pathname === "/" ? "home" : location.pathname.slice(1);
    const details = PAGE_PRESENCE[pageKey] ?? "У лаунчері";
    void invoke("discord_presence_update", { details, state: "Dream Future Launcher" }).catch(() => {});
  }, [location.pathname, logSessions, instancesForPresence, selectedAccount?.username]);
  const globalTitle = title.charAt(0).toUpperCase() + title.slice(1);

  return (
    <div className={`app-shell ${isDark ? "theme-dark" : "theme-light"}`}>
      {accountPanelOpen && <AccountQuickPanel onClose={() => setAccountPanelOpen(false)} />}
      <Sidebar onOpenAccount={() => setAccountPanelOpen(true)} />
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Dream Future Launcher</span><b>/</b><strong>{globalTitle}</strong></div>
          <div className="topbar-actions">
            <button className={`offline-button${isOnline ? " online" : ""}`} title={isOnline ? "Online" : "No network connection detected"}>
              {isOnline ? <Wifi size={14} /> : <WifiOff size={14} />} {isOnline ? "Online" : "Offline"}
            </button>
            <button className="icon-button" aria-label="Search"><Search size={17} /></button>
            <button className="icon-button" aria-label="Notifications"><Bell size={17} /><i /></button>
            <button className={`expand-button${location.pathname === "/downloads" ? " active" : ""}`} aria-label="Downloads" onClick={() => navigate("/downloads")}>
              <Download size={17} /><span>Downloads</span>
            </button>
            {aiHelperVisible && (
              <button className={`expand-button${location.pathname === "/ai-helper" ? " active" : ""}`} aria-label="AI Helper" onClick={() => navigate("/ai-helper")}>
                <Sparkles size={17} /><span>AI Helper</span>
              </button>
            )}
            <button className={`expand-button${location.pathname === "/logs" ? " active" : ""}`} aria-label="Logs" onClick={() => navigate("/logs")}>
              <Terminal size={17} /><span>Logs</span>
            </button>
            <div className="profile" role="button" tabIndex={0} style={{ cursor: "pointer" }} onClick={() => setAccountPanelOpen(true)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setAccountPanelOpen(true); }}>{resolveAvatarSrc(selectedAccount?.skinPath) ? <img className="profile-avatar-image" src={resolveAvatarSrc(selectedAccount?.skinPath)} alt="" /> : <div className="avatar"><UserRound size={15} /></div>}<span>{selectedAccount?.username ?? "Guest profile"}</span></div>
          </div>
        </header>
        <div className="page-content" ref={pageScrollRef}>
          {PAGES.map((page) => (
            <div key={page.key} style={{ display: location.pathname === page.path ? "contents" : "none" }}>{page.element}</div>
          ))}
        </div>
      </main>
    </div>
  );
}
