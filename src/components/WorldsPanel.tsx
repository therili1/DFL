import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, FileArchive, FolderOpen, Globe2, LoaderCircle, Play, Search, Trash2 } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { InstanceLibraryService, type WorldInfo } from "../services/instance/InstanceLibraryService";
import { InstanceContentService } from "../services/instance/InstanceContentService";
import { formatSize, timeAgo } from "../services/instance/format";

type Props = {
  /** Only worlds of this instance; omit for every instance. */
  instance?: string;
  onPlay: (instance: string, world: string) => void;
  onChanged?: (worlds: WorldInfo[]) => void;
  limit?: number;
};

export default function WorldsPanel({ instance, onPlay, onChanged, limit }: Props) {
  const [worlds, setWorlds] = useState<WorldInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await InstanceLibraryService.listWorlds(instance);
      setWorlds(list);
      onChanged?.(list);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setWorlds([]);
    }
  }, [instance]);
  useEffect(() => { void load(); }, [load]);

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(null), 4000); };
  const keyOf = (world: WorldInfo) => `${world.instanceName}/${world.worldName}`;

  const run = async (world: WorldInfo, action: () => Promise<void>) => {
    setBusy(keyOf(world));
    setError(null);
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(null); }
  };

  const backup = (world: WorldInfo) => run(world, async () => {
    const path = await InstanceLibraryService.backupWorld(world.instanceName, world.worldName);
    flash(`Backup saved: ${path}`);
  });
  const remove = (world: WorldInfo) => {
    if (!window.confirm(`Delete the world "${world.worldName}" (${formatSize(world.size)})? This cannot be undone.`)) return Promise.resolve();
    return run(world, async () => { await InstanceLibraryService.deleteWorld(world.instanceName, world.worldName); await load(); });
  };
  const installDatapack = (world: WorldInfo) => run(world, async () => {
    const picked = await InstanceContentService.browseDatapack();
    if (!picked) return;
    await InstanceContentService.installWorldDatapack(world.instanceName, world.worldName, picked);
    flash("Datapack installed.");
  });

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = (worlds ?? []).filter((world) => !needle || world.worldName.toLowerCase().includes(needle) || world.instanceName.toLowerCase().includes(needle));
    return limit ? filtered.slice(0, limit) : filtered;
  }, [worlds, search, limit]);

  return (
    <div className="worlds-panel">
      {!limit && <div className="files-heading">
        <h3>Worlds {worlds ? <small>({worlds.length})</small> : null}</h3>
        <div className="files-search"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search worlds…" /></div>
      </div>}
      {error && <div className="instance-error">{error}</div>}
      {notice && <div className="instance-meta launch-status-banner">{notice}</div>}
      {worlds === null ? <div className="data-dir-note"><LoaderCircle className="spin" size={13} /> Loading worlds…</div>
        : visible.length ? <ul className="world-list">
          {visible.map((world) => {
            const key = keyOf(world);
            const working = busy === key;
            return <li key={key} className="world-row">
              <div className="world-icon">{world.icon ? <img src={convertFileSrc(world.icon)} alt="" /> : <Globe2 size={20} />}</div>
              <div className="world-info">
                <strong>{world.worldName}</strong>
                <span>{!instance && <>{world.instanceName} · </>}{world.lastPlayed ? `played ${timeAgo(world.lastPlayed)}` : "never played"} · {formatSize(world.size)}</span>
              </div>
              <div className="world-actions">
                <button className="world-play" title="Launch and play this world (Minecraft 1.20+)" disabled={working} onClick={() => onPlay(world.instanceName, world.worldName)}><Play size={13} /> Play</button>
                <button title="Open folder" onClick={() => void run(world, () => InstanceLibraryService.openInFileManager(world.path))}><FolderOpen size={13} /></button>
                <button title="Install a datapack" disabled={working} onClick={() => void installDatapack(world)}><FileArchive size={13} /></button>
                <button title="Back up to a .zip" disabled={working} onClick={() => void backup(world)}>{working ? <LoaderCircle className="spin" size={13} /> : <Archive size={13} />}</button>
                <button title="Delete" className="danger-action" disabled={working} onClick={() => void remove(world)}><Trash2 size={13} /></button>
              </div>
            </li>;
          })}
        </ul>
        : <div className="java-empty"><Globe2 size={23} /><h3>{search ? "Nothing matches" : "Світів ще немає"}</h3><p>{search ? "Спробуйте інший запит." : "Створіть світ у грі, і він з'явиться тут."}</p></div>}
    </div>
  );
}
