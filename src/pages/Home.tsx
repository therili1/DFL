import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Blocks, Camera, Clock, Download, FileArchive, Globe2, ImageIcon, LoaderCircle, Play, Plus, Settings2, Store, UserRound } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { InstanceContentService, type WorldEntry, type ScreenshotEntry } from "../services/instance/InstanceContentService";
import { InstanceFilesService } from "../services/instance/InstanceFilesService";
import { useInstanceStore } from "../stores/InstanceStore";
import { useAccountStore } from "../stores/accountStore";
import { useLogsStore } from "../stores/logsStore";
import { getLastPlayed } from "../services/instance/lastPlayed";
import InstanceTile from "../components/InstanceTile";

const TABS = [
  { value: "worlds", label: "Світи" },
  { value: "screenshots", label: "Скріншоти" },
] as const;

function timeAgo(timestamp: number | undefined): string {
  if (!timestamp) return "Ще не запускали";
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return "Щойно";
  if (minutes < 60) return `${minutes} хв тому`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} год тому`;
  const days = Math.round(hours / 24);
  return days === 1 ? "Вчора" : `${days} дн тому`;
}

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
  const [worlds, setWorlds] = useState<WorldEntry[]>([]);
  const [screenshots, setScreenshots] = useState<ScreenshotEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installingFor, setInstallingFor] = useState<string | null>(null);
  const [lastPlayed, setLastPlayed] = useState<Record<string, number>>(() => getLastPlayed());

  // Counters in the stat cards need both lists up front, so load them once
  // (and refresh the "last played" times whenever the page is shown again).
  useEffect(() => {
    void InstanceContentService.listAllWorlds().then(setWorlds).catch(() => {});
    void InstanceContentService.listAllScreenshots().then(setScreenshots).catch(() => {});
  }, [instances.length]);
  useEffect(() => {
    const refresh = () => setLastPlayed(getLastPlayed());
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => { window.removeEventListener("focus", refresh); window.clearInterval(timer); };
  }, []);
  useEffect(() => { setLastPlayed(getLastPlayed()); }, [sessions]);

  const reloadLists = async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === "worlds") setWorlds(await InstanceContentService.listAllWorlds());
      else setScreenshots(await InstanceContentService.listAllScreenshots());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void reloadLists(); }, [tab]);

  const sorted = useMemo(
    () => [...instances].sort((a, b) => (lastPlayed[b.name] ?? 0) - (lastPlayed[a.name] ?? 0)),
    [instances, lastPlayed],
  );
  const featured = sorted[0];
  const recent = sorted.slice(0, 8);

  const launch = (name: string) => navigate("/instances", { state: { launch: name } });
  const openSettings = (name: string) => navigate("/instances", { state: { open: name } });
  const changePhoto = async (name: string) => {
    try {
      const picked = await InstanceFilesService.browseImage();
      if (!picked) return;
      await InstanceFilesService.setIcon(name, picked);
      await loadInstances();
    } catch (photoError) {
      setError(photoError instanceof Error ? photoError.message : String(photoError));
    }
  };

  const installDatapack = async (world: WorldEntry) => {
    const key = `${world.instanceName}/${world.worldName}`;
    setError(null);
    try {
      const path = await InstanceContentService.browseDatapack();
      if (!path) return;
      setInstallingFor(key);
      await InstanceContentService.installWorldDatapack(world.instanceName, world.worldName, path);
    } catch (installError) {
      setError(installError instanceof Error ? installError.message : String(installError));
    } finally {
      setInstallingFor(null);
    }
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
        <div className="home-stat"><Globe2 size={16} /><b>{worlds.length}</b><span>Світів</span></div>
        <div className="home-stat"><Camera size={16} /><b>{screenshots.length}</b><span>Скріншотів</span></div>
        <div className="home-stat" onClick={() => navigate("/accounts")}><UserRound size={16} /><b>{account?.username ?? "—"}</b><span>Акаунт</span></div>
      </section>

      <section className="home-actions">
        <button onClick={() => navigate("/instances")}><Plus size={15} /> Нова збірка</button>
        <button onClick={() => navigate("/marketplace")}><Store size={15} /> Знайти моди</button>
        <button onClick={() => navigate("/downloads")}><Download size={15} /> Завантаження</button>
        <button onClick={() => navigate("/accounts")}><UserRound size={15} /> Акаунти</button>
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

      {screenshots.length > 0 && (
        <section className="home-section">
          <div className="home-section-head"><h2>Останні скріншоти</h2></div>
          <div className="home-shots">
            {screenshots.slice(0, 6).map((shot) => <img key={`${shot.instanceName}/${shot.filename}`} src={convertFileSrc(shot.path)} alt={shot.filename} title={shot.instanceName} loading="lazy" />)}
          </div>
        </section>
      )}

      <section className="home-section">
        <div className="home-section-head"><h2>Бібліотека</h2></div>
        <div className="market-tabs">
          {TABS.map((item) => <button key={item.value} className={tab === item.value ? "active" : ""} onClick={() => setTab(item.value)}>{item.label}</button>)}
        </div>

        {error && <div className="java-error">{error}</div>}
        {loading && <div className="data-dir-note"><LoaderCircle className="spin" size={13} /> Loading...</div>}

        {tab === "worlds" && !loading && (
          worlds.length
            ? <div className="theme-list">
                {worlds.map((world) => {
                  const key = `${world.instanceName}/${world.worldName}`;
                  return <article className="theme-card" key={key}>
                    <div className="theme-pack-preview theme-pack-preview--placeholder"><Globe2 size={20} /></div>
                    <div className="theme-card-info"><h3>{world.worldName}</h3><code>{world.instanceName}</code></div>
                    <div className="java-actions">
                      <button onClick={() => void installDatapack(world)} disabled={installingFor === key}>
                        {installingFor === key ? <LoaderCircle className="spin" size={13} /> : <FileArchive size={13} />} Встановити датапак
                      </button>
                    </div>
                  </article>;
                })}
              </div>
            : <div className="java-empty"><Globe2 size={23} /><h3>Світів ще немає</h3><p>Створіть світ у грі, і він з'явиться тут.</p></div>
        )}

        {tab === "screenshots" && !loading && (
          screenshots.length
            ? <div className="screenshot-grid">
                {screenshots.map((shot) => <figure className="screenshot-item" key={`${shot.instanceName}/${shot.filename}`}>
                  <img src={convertFileSrc(shot.path)} alt={shot.filename} loading="lazy" />
                  <figcaption>{shot.instanceName}</figcaption>
                </figure>)}
              </div>
            : <div className="java-empty"><ImageIcon size={23} /><h3>Скріншотів ще немає</h3><p>Зробіть скріншот у грі (F2), і він з'явиться тут.</p></div>
        )}
      </section>
    </div>
  );
}
