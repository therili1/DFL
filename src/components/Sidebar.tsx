import { NavLink } from "react-router-dom";
import { Blocks, Home, Settings, Store, UserRound } from "lucide-react";
import Brand from "./Brand";
import { useLogsStore } from "../stores/logsStore";

type Item = { label: string; path: string; icon: typeof Home };

// Main places you go to play and to get content.
const mainItems: Item[] = [
  { label: "Home", path: "/", icon: Home },
  { label: "Instances", path: "/instances", icon: Blocks },
  { label: "Marketplace", path: "/marketplace", icon: Store },
];
// Account + app settings live at the bottom, away from the daily-use items.
const bottomItems: Item[] = [
  { label: "Accounts", path: "/accounts", icon: UserRound },
  { label: "Settings", path: "/settings", icon: Settings },
];

function NavItem({ item }: { item: Item }) {
  const Icon = item.icon;
  return (
    <NavLink to={item.path} end={item.path === "/"} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
      <Icon size={18} strokeWidth={1.8} />
      <span>{item.label}</span>
    </NavLink>
  );
}

export default function Sidebar() {
  const sessions = useLogsStore((state) => state.sessions);
  const running = Object.values(sessions).find((session) => session.status === "running");

  return (
    <aside className="sidebar">
      <Brand />
      <div className="sidebar-divider" />
      <nav className="nav-list" aria-label="Main navigation">
        {mainItems.map((item) => <NavItem key={item.path} item={item} />)}
      </nav>
      <div className="sidebar-spacer" />
      <nav className="nav-list nav-list--bottom" aria-label="Account and settings">
        {bottomItems.map((item) => <NavItem key={item.path} item={item} />)}
      </nav>
      <div className="sidebar-footer">
        <div className={`status-dot${running ? " running" : ""}`} />
        <div>
          <strong>{running ? `Playing ${running.instanceName}` : "Ready"}</strong>
          <span>{running ? `Minecraft ${running.version}` : "Nothing is running"}</span>
        </div>
      </div>
    </aside>
  );
}
