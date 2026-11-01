import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Box, Camera, Check, Copy, Download, ExternalLink, Eye, EyeOff, FolderOpen, Globe, ImagePlus, Layers, LoaderCircle, Package, Pencil, Play, Plus, RefreshCw, Search, Settings2, StickyNote, Trash2, ArrowUpCircle } from "lucide-react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { Instance } from "../services/InstanceManager";
import { InstanceFilesService, type FileCategory, type InstanceFileEntry } from "../services/instance/InstanceFilesService";
import { InstanceContentService, type ScreenshotEntry } from "../services/instance/InstanceContentService";
import { ModUpdateService, type FileUpdate } from "../services/modrinth/ModUpdateService";
import { MemoryManager } from "../services/launcher/MemoryManager";
import { getInstanceSettings, saveInstanceSettings, type InstanceSettings } from "../services/instance/instanceSettings";

type TabKey = "mods" | "resourcepacks" | "shaderpacks" | "notes" | "worlds" | "screenshots" | "settings";

const TABS: { key: TabKey; label: string; icon: typeof Box }[] = [
  { key: "mods", label: "Mods", icon: Package },
  { key: "resourcepacks", label: "Resource packs", icon: Layers },
  { key: "shaderpacks", label: "Shader packs", icon: Box },
  { key: "notes", label: "Notes", icon: StickyNote },
  { key: "worlds", label: "Worlds", icon: Globe },
  { key: "screenshots", label: "Screenshots", icon: Camera },
  { key: "settings", label: "Settings", icon: Settings2 },
];

type Props = {
  instance: Instance;
  launching: boolean;
  onBack: () => void;
  onLaunch: () => void;
  onChangePhoto: () => void;
  onOpenFolder: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDownloadContent: () => void;
};

export default function InstanceDetail(props: Props) {
  const { instance } = props;
  const [tab, setTab] = useState<TabKey>("mods");
  const subtitle = `${instance.minecraftVersion} · ${instance.loader}${instance.loaderVersion && instance.loader !== "Vanilla" ? ` ${instance.loaderVersion}` : ""}`;

  return (
    <div className="instance-detail">
      <div className="instance-detail-head">
        <button className="secondary-button" onClick={props.onBack}><ArrowLeft size={14} /> Instances</button>
        <div className="instance-detail-photo">{instance.iconPath ? <img src={convertFileSrc(instance.iconPath)} alt="" /> : <Box size={22} />}</div>
        <div className="instance-detail-title"><h2>{instance.name}</h2><span>{subtitle}</span></div>
        <div className="instance-detail-actions">
          <button className="primary-button" onClick={props.onLaunch} disabled={props.launching}>{props.launching ? <LoaderCircle className="spin" size={14} /> : <Play size={14} />} Play</button>
          <button className="secondary-button" title="Change photo" onClick={props.onChangePhoto}><ImagePlus size={14} /></button>
          <button className="secondary-button" title="Rename" onClick={props.onRename}><Pencil size={14} /></button>
          <button className="secondary-button" title="Duplicate" onClick={props.onDuplicate}><Copy size={14} /></button>
          <button className="secondary-button" title="Open folder" onClick={props.onOpenFolder}><FolderOpen size={14} /></button>
          <button className="secondary-button danger-action" title="Delete" onClick={props.onDelete}><Trash2 size={14} /></button>
        </div>
      </div>
      <div className="instance-detail-body">
        <nav className="instance-detail-tabs" aria-label="Instance sections">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}><Icon size={16} /> {label}</button>
          ))}
        </nav>
        <section className="instance-detail-content">
          {tab === "mods" && <FilesTab key="mods" instance={instance} category="mod" noun="mods" onDownload={props.onDownloadContent} onOpenFolder={props.onOpenFolder} />}
          {tab === "resourcepacks" && <FilesTab key="rp" instance={instance} category="resourcepack" noun="resource packs" onDownload={props.onDownloadContent} onOpenFolder={props.onOpenFolder} />}
          {tab === "shaderpacks" && <FilesTab key="sh" instance={instance} category="shader" noun="shader packs" onDownload={props.onDownloadContent} onOpenFolder={props.onOpenFolder} />}
          {tab === "notes" && <NotesTab instance={instance} />}
          {tab === "worlds" && <WorldsTab instance={instance} />}
          {tab === "screenshots" && <ScreenshotsTab instance={instance} />}
          {tab === "settings" && <SettingsTab instance={instance} />}
        </section>
      </div>
    </div>
  );
}

type SortKey = "name" | "version" | "modified";

function FilesTab({ instance, category, noun, onDownload, onOpenFolder }: { instance: Instance; category: FileCategory; noun: string; onDownload: () => void; onOpenFolder: () => void }) {
  const [entries, setEntries] = useState<InstanceFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: "name", asc: true });
  const [notice, setNotice] = useState<string | null>(null);
  const [known, setKnown] = useState<Set<string>>(new Set());
  const [updates, setUpdates] = useState<Map<string, FileUpdate>>(new Map());
  const [checked, setChecked] = useState(false);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setEntries(await InstanceFilesService.list(instance.name, category)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setLoading(false); }
  }, [instance.name, category]);
  useEffect(() => { void load(); }, [load]);

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(null), 2200); };

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = entries.filter((item) => !needle || item.displayName.toLowerCase().includes(needle) || item.filename.toLowerCase().includes(needle));
    const sign = sort.asc ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sort.key === "modified") return (a.modified - b.modified) * sign;
      if (sort.key === "version") return (a.version ?? "").localeCompare(b.version ?? "") * sign;
      return a.displayName.toLowerCase().localeCompare(b.displayName.toLowerCase()) * sign;
    });
  }, [entries, search, sort]);

  const selectedEntries = entries.filter((item) => selected.has(item.filename));
  const toggleSort = (key: SortKey) => setSort((current) => current.key === key ? { key, asc: !current.asc } : { key, asc: true });
  const selectRow = (filename: string, event: React.MouseEvent) => {
    setSelected((current) => {
      const next = new Set(event.ctrlKey || event.metaKey ? current : []);
      if (event.ctrlKey || event.metaKey) { if (next.has(filename)) next.delete(filename); else next.add(filename); } else next.add(filename);
      return next;
    });
  };

  const switchedName = (filename: string, enabled: boolean) => enabled ? filename.replace(/\.disabled$/, "") : (filename.endsWith(".disabled") ? filename : `${filename}.disabled`);
  const setEnabled = async (targets: InstanceFileEntry[], enabled: boolean) => {
    const changing = targets.filter((item) => item.enabled !== enabled);
    if (!changing.length) return;
    setError(null);
    try {
      for (const item of changing) await InstanceFilesService.setEnabled(instance.name, category, item.filename, enabled);
      const renamed = new Map(changing.map((item) => [item.filename, switchedName(item.filename, enabled)]));
      setEntries((current) => current.map((item) => renamed.has(item.filename) ? { ...item, filename: renamed.get(item.filename)!, enabled } : item));
      setSelected((current) => new Set([...current].map((name) => renamed.get(name) ?? name)));
      setKnown((current) => new Set([...current].map((name) => renamed.get(name) ?? name)));
      setUpdates((current) => new Map([...current].map(([name, value]) => [renamed.get(name) ?? name, { ...value, filename: renamed.get(name) ?? name }])));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      await load();
    }
  };
  const remove = async () => {
    if (!selectedEntries.length || !window.confirm(`Delete ${selectedEntries.length} selected ${selectedEntries.length === 1 ? "file" : "files"}?`)) return;
    setError(null);
    try {
      for (const item of selectedEntries) await InstanceContentService.removeFile(instance.name, category, item.filename);
      setSelected(new Set());
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); await load(); }
  };
  const addFile = async () => {
    setError(null);
    try {
      const path = await InstanceContentService.browseLocalFile();
      if (!path) return;
      await InstanceContentService.addFile(instance.name, category, path);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const exportList = async () => {
    const lines = entries.filter((item) => item.enabled).map((item) => `${item.displayName}${item.version ? ` ${item.version}` : ""}`);
    try { await navigator.clipboard.writeText(lines.join("\n")); flash(`Copied ${lines.length} ${noun} to the clipboard`); }
    catch { flash("Could not access the clipboard"); }
  };
  const checkForUpdates = async () => {
    setChecking(true);
    setError(null);
    try {
      const outcome = await ModUpdateService.check(instance.name, category, instance.minecraftVersion, instance.loader);
      setKnown(outcome.known);
      setUpdates(outcome.updates);
      setChecked(true);
      flash(outcome.updates.size ? `Updates available: ${outcome.updates.size}` : "Everything is up to date");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setChecking(false);
    }
  };
  const applyUpdates = async (targets: FileUpdate[]) => {
    if (!targets.length) return;
    setUpdating(true);
    setError(null);
    try {
      for (const target of targets) await ModUpdateService.apply(instance.name, instance.gameDirectory || "", category, target);
      flash(`Updated ${targets.length} ${targets.length === 1 ? "file" : "files"}`);
      setUpdates(new Map());
      setSelected(new Set());
      await load();
      setChecked(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      await load();
    } finally {
      setUpdating(false);
    }
  };
  const selectedUpdates = selectedEntries.map((item) => updates.get(item.filename)).filter((item): item is FileUpdate => !!item);
  const homepage = selectedEntries.length === 1 ? selectedEntries[0].homepage : null;
  const arrow = (key: SortKey) => sort.key === key ? (sort.asc ? " ▲" : " ▼") : "";
  const when = (seconds: number) => seconds ? new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "";
  const enabledCount = entries.filter((item) => item.enabled).length;

  return (
    <div className="files-tab">
      <div className="files-main">
        <div className="files-heading"><h3>{noun.charAt(0).toUpperCase() + noun.slice(1)} <small>({entries.length}{enabledCount !== entries.length ? `, ${enabledCount} enabled` : ""})</small></h3>
          <div className="files-search"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${noun}…`} /></div>
        </div>
        {error && <div className="instance-error">{error}</div>}
        {notice && <div className="instance-meta launch-status-banner">{notice}</div>}
        <div className="files-table-wrap">
          {loading ? <div className="data-dir-note"><LoaderCircle className="spin" size={13} /> Reading {noun}…</div> : (
            <table className="files-table">
              <thead><tr><th className="col-on">On</th><th className="col-icon" /><th onClick={() => toggleSort("name")}>Name{arrow("name")}</th><th onClick={() => toggleSort("version")}>Version{arrow("version")}</th><th onClick={() => toggleSort("modified")}>Modified{arrow("modified")}</th><th>Source</th></tr></thead>
              <tbody>
                {visible.map((item) => (
                  <tr key={item.filename} className={`${selected.has(item.filename) ? "selected" : ""}${item.enabled ? "" : " disabled"}`} onClick={(event) => selectRow(item.filename, event)}>
                    <td className="col-on"><input type="checkbox" checked={item.enabled} onClick={(event) => event.stopPropagation()} onChange={() => void setEnabled([item], !item.enabled)} /></td>
                    <td className="col-icon">{item.icon ? <img src={item.icon} alt="" /> : <span className="files-icon-fallback"><Package size={15} /></span>}</td>
                    <td title={item.filename}>{item.displayName}</td>
                    <td>{updates.get(item.filename) ? <span className="update-available" title="Update available">{item.version ?? "?"} → {updates.get(item.filename)!.newVersion}</span> : (item.version ?? "")}</td>
                    <td>{when(item.modified)}</td>
                    <td>{checked ? (known.has(item.filename) ? "Modrinth" : "Unknown") : ""}</td>
                  </tr>
                ))}
                {!visible.length && <tr><td colSpan={6} className="files-empty">{entries.length ? "Nothing matches your search." : `No ${noun} yet. Use “Download” or “Add file”.`}</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <aside className="files-actions">
        <button onClick={onDownload}><Download size={14} /> Download {noun}</button>
        <button onClick={() => void addFile()}><Plus size={14} /> Add file</button>
        <hr />
        <button disabled={checking || updating || !entries.length} onClick={() => void checkForUpdates()}>{checking ? <LoaderCircle className="spin" size={14} /> : <RefreshCw size={14} />} Check for updates</button>
        <button disabled={updating || !selectedUpdates.length} onClick={() => void applyUpdates(selectedUpdates)}>{updating ? <LoaderCircle className="spin" size={14} /> : <ArrowUpCircle size={14} />} Update selected{selectedUpdates.length ? ` (${selectedUpdates.length})` : ""}</button>
        <button disabled={updating || !updates.size} onClick={() => void applyUpdates([...updates.values()])}><ArrowUpCircle size={14} /> Update all{updates.size ? ` (${updates.size})` : ""}</button>
        <hr />
        <button disabled={!selectedEntries.length} onClick={() => void remove()}><Trash2 size={14} /> Delete</button>
        <button disabled={!selectedEntries.length} onClick={() => void setEnabled(selectedEntries, true)}><Eye size={14} /> Enable</button>
        <button disabled={!selectedEntries.length} onClick={() => void setEnabled(selectedEntries, false)}><EyeOff size={14} /> Disable</button>
        <hr />
        <button disabled={!homepage} onClick={() => homepage && void invoke("open_theme_url", { url: homepage })}><ExternalLink size={14} /> View homepage</button>
        <button disabled={!entries.length} onClick={() => void exportList()}>{notice ? <Check size={14} /> : <Copy size={14} />} Export list</button>
        <div className="files-actions-spacer" />
        <button onClick={onOpenFolder}><FolderOpen size={14} /> Open folder</button>
      </aside>
    </div>
  );
}

function NotesTab({ instance }: { instance: Instance }) {
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(true);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    InstanceFilesService.readNotes(instance.name).then((value) => { if (!cancelled) { setText(value); setLoaded(true); } }).catch(() => setLoaded(true));
    return () => { cancelled = true; };
  }, [instance.name]);
  const change = (value: string) => {
    setText(value);
    setSaved(false);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void InstanceFilesService.writeNotes(instance.name, value).then(() => setSaved(true)).catch(() => {}); }, 600);
  };
  return (
    <div className="notes-tab">
      <div className="files-heading"><h3>Notes</h3><span className="data-dir-note">{saved ? "Saved" : "Saving…"}</span></div>
      <textarea value={text} disabled={!loaded} onChange={(event) => change(event.target.value)} placeholder="Anything worth remembering about this instance: server IPs, mod ideas, what you broke last time…" />
    </div>
  );
}

function WorldsTab({ instance }: { instance: Instance }) {
  const [worlds, setWorlds] = useState<string[] | null>(null);
  useEffect(() => { InstanceContentService.get(instance.name).then((summary) => setWorlds(summary.worlds)).catch(() => setWorlds([])); }, [instance.name]);
  return (
    <div className="files-main">
      <div className="files-heading"><h3>Worlds {worlds ? <small>({worlds.length})</small> : null}</h3></div>
      {worlds === null ? <div className="data-dir-note"><LoaderCircle className="spin" size={13} /> Loading…</div>
        : worlds.length ? <ul className="simple-list">{worlds.map((world) => <li key={world}><Globe size={14} /> {world}</li>)}</ul>
        : <p className="data-dir-note">No worlds yet.</p>}
    </div>
  );
}

function ScreenshotsTab({ instance }: { instance: Instance }) {
  const [shots, setShots] = useState<ScreenshotEntry[] | null>(null);
  useEffect(() => { InstanceContentService.listAllScreenshots().then((all) => setShots(all.filter((item) => item.instanceName === instance.name))).catch(() => setShots([])); }, [instance.name]);
  return (
    <div className="files-main">
      <div className="files-heading"><h3>Screenshots {shots ? <small>({shots.length})</small> : null}</h3></div>
      {shots === null ? <div className="data-dir-note"><LoaderCircle className="spin" size={13} /> Loading…</div>
        : shots.length ? <div className="shots-grid">{shots.map((shot) => <img key={shot.path} src={convertFileSrc(shot.path)} alt={shot.filename} title={shot.filename} loading="lazy" />)}</div>
        : <p className="data-dir-note">No screenshots yet. Press F2 in game.</p>}
    </div>
  );
}

function SettingsTab({ instance }: { instance: Instance }) {
  const memory = MemoryManager.getInfo();
  const [settings, setSettings] = useState<InstanceSettings>(() => getInstanceSettings(instance.name));
  const update = (patch: Partial<InstanceSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      next.ramMax = Math.min(memory.maximumMemoryMb, Math.max(512, next.ramMax));
      next.ramMin = Math.min(next.ramMax, Math.max(256, next.ramMin));
      saveInstanceSettings(instance.name, next);
      return next;
    });
  };
  const gb = (mb: number) => `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB`;
  return (
    <div className="settings-tab">
      <div className="files-heading"><h3>Settings</h3><span className="data-dir-note">Saved automatically. Applies to this instance only.</span></div>
      <label className="setting-block">
        <span>Maximum memory — <b>{gb(settings.ramMax)}</b> <small>(your system has {gb(memory.systemMemoryMb)})</small></span>
        <input type="range" min={1024} max={memory.maximumMemoryMb} step={256} value={Math.min(settings.ramMax, memory.maximumMemoryMb)} onChange={(event) => update({ ramMax: Number(event.target.value) })} />
      </label>
      <label className="setting-block">
        <span>Minimum memory — <b>{gb(settings.ramMin)}</b></span>
        <input type="range" min={256} max={Math.max(256, settings.ramMax)} step={256} value={Math.min(settings.ramMin, settings.ramMax)} onChange={(event) => update({ ramMin: Number(event.target.value) })} />
      </label>
      <div className="setting-row-inline">
        <label>Window width<input type="number" min={320} value={settings.width} onChange={(event) => update({ width: Number(event.target.value) || 1280 })} /></label>
        <label>Window height<input type="number" min={240} value={settings.height} onChange={(event) => update({ height: Number(event.target.value) || 720 })} /></label>
      </div>
      <label className="setting-block">
        <span>Extra Java arguments</span>
        <textarea value={settings.javaArgs} onChange={(event) => update({ javaArgs: event.target.value })} placeholder="-XX:+UseG1GC -Dsome.flag=true" />
      </label>
    </div>
  );
}
