import { NavLink } from "react-router-dom";
import { Blocks, Home, Settings, Store, UserRound, Users } from "lucide-react";
import { useLogsStore } from "../stores/logsStore";
import { useAccountStore } from "../stores/accountStore";
import { resolveAvatarSrc } from "../services/accounts/OfflineAccount";

type Item = { label: string; title: string; path: string; icon: typeof Home };

// Narrow floating rail: an icon with a short label under it.
const mainItems: Item[] = [
  { label: "Home", title: "Home", path: "/", icon: Home },
  { label: "Instances", title: "Instances", path: "/instances", icon: Blocks },
  { label: "Market", title: "Marketplace", path: "/marketplace", icon: Store },
];
const bottomItems: Item[] = [
  { label: "Accounts", title: "Accounts", path: "/accounts", icon: Users },
  { label: "Settings", title: "Settings", path: "/settings", icon: Settings },
];

function RailItem({ item }: { item: Item }) {
  const Icon = item.icon;
  return (
    <NavLink to={item.path} end={item.path === "/"} title={item.title} className={({ isActive }) => `rail-item${isActive ? " active" : ""}`}>
      <Icon size={21} strokeWidth={1.8} />
      <span>{item.label}</span>
    </NavLink>
  );
}

export default function Sidebar({ onOpenAccount }: { onOpenAccount?: () => void }) {
  const sessions = useLogsStore((state) => state.sessions);
  const account = useAccountStore((state) => state.selectedAccount);
  const running = Object.values(sessions).find((session) => session.status === "running");
  const avatar = resolveAvatarSrc(account?.skinPath);

  return (
    <aside className="rail" aria-label="Main navigation">
      <NavLink to="/" className="rail-logo" title="Dream Future Launcher"><img src="/logo.png" alt="DFL" /></NavLink>
      <nav className="rail-group">
        {mainItems.map((item) => <RailItem key={item.path} item={item} />)}
      </nav>
      <div className="rail-spacer" />
      <div className="rail-sep" />
      <nav className="rail-group">
        {bottomItems.map((item) => <RailItem key={item.path} item={item} />)}
      </nav>
      <button className="rail-avatar" onClick={onOpenAccount} title={running ? `Playing ${running.instanceName}` : (account?.username ?? "Guest profile")} aria-label="Account">
        {avatar ? <img src={avatar} alt="" /> : <UserRound size={17} />}
        <span className={`rail-dot${running ? " running" : ""}`} />
      </button>
    </aside>
  );
}
