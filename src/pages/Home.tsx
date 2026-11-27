import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Blocks, Camera, Clock, Discord, Download, Globe2, Play, Plus, Settings2, Store, UserRound } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { InstanceLibraryService, type ShotInfo } from "../services/instance/InstanceLibraryService";
import { InstanceFilesService } from "../services/instance/InstanceFilesService";
import { useInstanceStore } from "../stores/InstanceStore";
import { useAccountStore } from "../stores/accountStore";
import { useLogsStore } from "../stores/logsStore";
import { getLastPlayed } from "../services/instance/lastPlayed";
import { timeAgo } from "../services/instance/format";
import InstanceTile from "../components/InstanceTile";
import WorldsPanel from "../components/WorldsPanel";
import ScreenshotsPanel, { ShotThumb } from "../components/ScreenshotsPanel";

const TABS = [
  { value: "worlds", label: "Світи" },
  { value: "screenshots", label: "Скріншоти" },
] as const;

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Доброї ночі";
  if (hour < 12) return "Доброго ранку";
  if (hour < 18) return "Доброго дня";
  return "Доброго вечора";
}

export default function Home() {
  const navigate = useNavigate();
  const instances = useInstanceStore((state) => state.instances);
  const loadInstances = useInstanceStore((state) => state.loadInstances);
  const account = useAccountStore((state) => state.selectedAccount);
  const sessions = useLogsStore((state) => state.sessions);
  const running = Object.values(sessions).find((session) => session.status === "running");

  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>("worlds");
  const [worldCount, setWorldCount] = useState(0);
  const [shots, setShots] = useState<ShotInfo[]>([]);
  const [lastPlayed, setLastPlayed] = useState<Record<string, number>>(() => getLastPlayed());

  // Counters and the screenshot strip need the data up front.
  useEffect(() => {
    void InstanceLibraryService.listWorlds().then((list) => setWorldCount(list.length)).catch(() => {});
    void InstanceLibraryService.listShots().then(setShots).catch(() => {});
  }, [instances.length]);
  useEffect(() => {
    const refresh = () => setLastPlayed(getLastPlayed());
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => { window.removeEventListener("focus", refresh); window.clearInterval(timer); };
  }, []);
  useEffect(() => { setLastPlayed(getLastPlayed()); }, [sessions]);

  const sorted = useMemo(
    () => [...instances].sort((a, b) => (lastPlayed[b.name] ?? 0) - (lastPlayed[a.name] ?? 0)),
    [instances, lastPlayed],
  );
  const featured = sorted[0];
  const recent = sorted.slice(0, 8);

  const launch = (name: string, extra?: { world?: string }) => navigate("/instances", { state: { launch: name, ...extra } });
  const openSettings = (name: string) => navigate("/instances", { state: { open: name } });
  const changePhoto = async (name: string) => {
    try {
      const picked = await InstanceFilesService.browseImage();
      if (!picked) return;
      await InstanceFilesService.setIcon(name, picked);
      await loadInstances();
    } catch { /* the instance page shows errors; nothing to add here */ }
  };

  const featuredSubtitle = featured
    ? `${featured.minecraftVersion} · ${featured.loader}${featured.loaderVersion && featured.loader !== "Vanilla" ? ` ${featured.loaderVersion}` : ""}`
    : "";

  return (
    <div className="home-page">
      <section className="home-hero">
        <img className="home-hero-logo" src="/logo.png" alt="" />
        <div className="home-hero-text">
          <span className="eyebrow">DREAM FUTURE LAUNCHER</span>
          <h1>{greeting()}{account?.username ? `, ${account.username}` : ""}</h1>
          <p>{running ? `Зараз запущено: ${running.instanceName}` : featured ? "Готові продовжити?" : "Створіть першу збірку, щоб почати грати."}</p>
        </div>
        {featured ? (
          <div className="home-continue">
            <div className="home-continue-photo">
              {featured.iconPath ? <img src={convertFileSrc(featured.iconPath)} alt="" /> : <Blocks size={26} />}
            </div>
            <div className="home-continue-info">
              <strong>{featured.name}</strong>
              <span>{featuredSubtitle}</span>
              <span className="home-continue-time"><Clock size={11} /> {timeAgo(lastPlayed[featured.name])}</span>
            </div>
            <button className="primary-button" onClick={() => launch(featured.name)} disabled={!!running}><Play size={15} /> Play</button>
            <button className="secondary-button" title="Instance settings" onClick={() => openSettings(featured.name)}><Settings2 size={15} /></button>
          </div>
        ) : (
          <button className="primary-button" onClick={() => navigate("/instances")}><Plus size={15} /> Create instance</button>
        )}
      </section>

      <section className="home-stats">
        <div className="home-stat" onClick={() => navigate("/instances")}><Blocks size={16} /><b>{instances.length}</b><span>Збірок</span></div>
        <div className="home-stat"><Globe2 size={16} /><b>{worldCount}</b><span>Світів</span></div>
        <div className="home-stat"><Camera size={16} /><b>{shots.length}</b><span>Скріншотів</span></div>
        <div className="home-stat" onClick={() => navigate("/accounts")}><UserRound size={16} /><b>{account?.username ?? "—"}</b><span>Акаунт</span></div>
      </section>

      <section className="home-actions">
        <button onClick={() => navigate("/instances")}><Plus size={15} /> Нова збірка</button>
        <button onClick={() => navigate("/marketplace")}><Store size={15} /> Знайти моди</button>
        <button onClick={() => navigate("/downloads")}><Download size={15} /> Завантаження</button>
        <button onClick={() => navigate("/accounts")}><UserRound size={15} /> Акаунти</button>
      </section>

      <section className="home-server-promo">
        <div className="promo-card">
          <div className="promo-icon"><Discord size={20} /></div>
          <div className="promo-body">
            <strong className="promo-title">Граєш на сервері Final Breach?</strong>
            <p className="promo-text">Приєднайся до спільноти, знайди спадособи та розповідай про свої пригоди у Discord.</p>
          </div>
          <a className="promo-link" href="https://discord.gg/GyCtaKAGx4" target="_blank" rel="noopener noreferrer">Приєднатись до сервера</a>
        </div>
      </section>

      {recent.length > 0 && (
        <section className="home-section">
          <div className="home-section-head"><h2>Нещодавні збірки</h2><button className="link-button" onClick={() => navigate("/instances")}>Усі збірки →</button></div>
          <div className="instance-tiles instance-tiles--m">
            {recent.map((instance) => (
              <InstanceTile key={instance.name} instance={instance} launching={false}
                onOpenSettings={() => openSettings(instance.name)}
                onLaunch={() => launch(instance.name)}
                onChangePhoto={() => void changePhoto(instance.name)} />
            ))}
          </div>
        </section>
      )}

      {shots.length > 0 && (
        <section className="home-section">
          <div className="home-section-head"><h2>Останні скріншоти</h2><button className="link-button" onClick={() => setTab("screenshots")}>Усі →</button></div>
          <div className="home-shots">
            {shots.slice(0, 6).map((shot) => <ShotThumb key={shot.path} shot={shot} onClick={() => setTab("screenshots")} />)}
          </div>
        </section>
      )}

      <section className="home-section">
        <div className="home-section-head"><h2>Бібліотека</h2></div>
        <div className="market-tabs">
          {TABS.map((item) => <button key={item.value} className={tab === item.value ? "active" : ""} onClick={() => setTab(item.value)}>{item.label}</button>)}
        </div>
        {tab === "worlds"
          ? <WorldsPanel onPlay={(instanceName, world) => launch(instanceName, { world })} onChanged={(list) => setWorldCount(list.length)} />
          : <ScreenshotsPanel />}
      </section>
    </div>
  );
}
