import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Box, Camera, Check, Copy, Download, ExternalLink, Eye, EyeOff, FolderOpen, Globe, ImagePlus, Layers, LoaderCircle, Package, Pencil, Play, Plus, RefreshCw, Search, Settings2, StickyNote, Trash2, ArrowUpCircle, ArrowUp, ArrowDown, Server, ShieldCheck, AlertTriangle } from "lucide-react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { Instance } from "../services/InstanceManager";
import { InstanceFilesService, type FileCategory, type InstanceFileEntry } from "../services/instance/InstanceFilesService";
import { InstanceContentService } from "../services/instance/InstanceContentService";
import { ModUpdateService, type FileUpdate } from "../services/modrinth/ModUpdateService";
import { InstanceServersService, type ServerEntry, type ServerStatus } from "../services/instance/InstanceServersService";
import { InstanceCheckService, type CheckReport, type UpgradePlan, type MissingDependency } from "../services/modrinth/InstanceCheckService";
import { useInstanceStore } from "../stores/InstanceStore";
import WorldsPanel from "./WorldsPanel";
import ScreenshotsPanel from "./ScreenshotsPanel";
import { MemoryManager } from "../services/launcher/MemoryManager";
import { getInstanceSettings, saveInstanceSettings, type InstanceSettings } from "../services/instance/instanceSettings";

type TabKey = "mods" | "resourcepacks" | "shaderpacks" | "notes" | "worlds" | "servers" | "screenshots" | "check" | "settings";

const TABS: { key: TabKey; label: string; icon: typeof Box }[] = [
  { key: "mods", label: "Mods", icon: Package },
  { key: "resourcepacks", label: "Resource packs", icon: Layers },
  { key: "shaderpacks", label: "Shader packs", icon: Box },
  { key: "notes", label: "Notes", icon: StickyNote },
  { key: "worlds", label: "Worlds", icon: Globe },
  { key: "servers", label: "Servers", icon: Server },
  { key: "screenshots", label: "Screenshots", icon: Camera },
  { key: "check", label: "Check", icon: ShieldCheck },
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
  onBrowseServers: () => void;
  onPlayServer: (address: string) => void;
  onPlayWorld: (world: string) => void;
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
          {tab === "worlds" && <WorldsTab instance={instance} onPlay={props.onPlayWorld} />}
          {tab === "servers" && <ServersTab instance={instance} onBrowse={props.onBrowseServers} onPlay={props.onPlayServer} launching={props.launching} />}
          {tab === "screenshots" && <ScreenshotsTab instance={instance} />}
          {tab === "check" && <CheckTab instance={instance} />}
          {tab === "settings" && <SettingsTab instance={instance} onOpenCheck={() => setTab("check")} />}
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

function WorldsTab({ instance, onPlay }: { instance: Instance; onPlay: (world: string) => void }) {
  return <div className="files-main"><WorldsPanel instance={instance.name} onPlay={(_instanceName, world) => onPlay(world)} /></div>;
}

function ScreenshotsTab({ instance }: { instance: Instance }) {
  return <div className="files-main"><ScreenshotsPanel instance={instance.name} /></div>;
}

function SettingsTab({ instance, onOpenCheck }: { instance: Instance; onOpenCheck: () => void }) {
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
      <div className="setting-block check-callout">
        <span><b>Check instance</b> <small>— are the mods up to date, is anything missing, and which Minecraft version fits all of them?</small></span>
        <button className="secondary-button" style={{ alignSelf: "flex-start" }} onClick={onOpenCheck}><ShieldCheck size={14} /> Open the check</button>
      </div>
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
      <div className="setting-block discord-block">
        <span><b>Discord status</b> <small>for this instance while it is running</small></span>
        <label className="inline-check"><input type="checkbox" checked={settings.discordEnabled} onChange={(event) => update({ discordEnabled: event.target.checked })} /> Show my status in Discord</label>
        <div className="setting-row-inline">
          <label>Top line<input type="text" style={{ width: 260 }} value={settings.discordDetails} placeholder="Грає у {instance}" disabled={!settings.discordEnabled} onChange={(event) => update({ discordDetails: event.target.value })} /></label>
          <label>Second line<input type="text" style={{ width: 260 }} value={settings.discordState} placeholder="Minecraft {version}" disabled={!settings.discordEnabled} onChange={(event) => update({ discordState: event.target.value })} /></label>
        </div>
        <small>You can use {"{instance}"} {"{version}"} {"{loader}"} {"{player}"}. Leave a line empty to use the default.</small>
      </div>
      <label className="setting-block">
        <span>Extra Java arguments</span>
        <textarea value={settings.javaArgs} onChange={(event) => update({ javaArgs: event.target.value })} placeholder="-XX:+UseG1GC -Dsome.flag=true" />
      </label>
    </div>
  );
}


function ServersTab({ instance, onBrowse, onPlay, launching }: { instance: Instance; onBrowse: () => void; onPlay: (address: string) => void; launching: boolean }) {
  const [servers, setServers] = useState<ServerEntry[]>([]);
  const [statuses, setStatuses] = useState<Record<string, ServerStatus | "loading">>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ index: number | null; name: string; ip: string } | null>(null);

  const refreshStatus = useCallback(async (list: ServerEntry[]) => {
    setStatuses(Object.fromEntries(list.map((item) => [item.ip, "loading" as const])));
    const queue = [...list];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const result = await InstanceServersService.ping(item.ip).catch(() => ({ online: false, players: 0, maxPlayers: 0, version: "", motd: "", latencyMs: 0, error: "Offline" }) as ServerStatus);
        setStatuses((current) => ({ ...current, [item.ip]: result }));
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await InstanceServersService.list(instance.name);
      setServers(list);
      setLoading(false);
      void refreshStatus(list);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setLoading(false);
    }
  }, [instance.name, refreshStatus]);
  useEffect(() => { void load(); }, [load]);

  const persist = async (next: ServerEntry[]) => {
    setError(null);
    try {
      await InstanceServersService.save(instance.name, next);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const submitForm = async () => {
    if (!form || !form.ip.trim()) return;
    const entry: ServerEntry = { name: form.name.trim() || form.ip.trim(), ip: form.ip.trim(), sourceIndex: form.index === null ? null : servers[form.index]?.sourceIndex ?? null };
    const next = form.index === null ? [...servers, entry] : servers.map((item, index) => index === form.index ? { ...item, name: entry.name, ip: entry.ip } : item);
    setForm(null);
    await persist(next);
  };
  const move = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= servers.length) return;
    const next = [...servers];
    [next[index], next[target]] = [next[target], next[index]];
    await persist(next);
  };
  const remove = async (index: number) => {
    if (!window.confirm(`Remove "${servers[index].name}" from the list?`)) return;
    await persist(servers.filter((_, position) => position !== index));
  };

  return (
    <div className="files-main servers-tab">
      <div className="files-heading"><h3>Servers <small>({servers.length})</small></h3>
        <div className="servers-head-actions">
          <button className="secondary-button" onClick={() => void refreshStatus(servers)} disabled={!servers.length}><RefreshCw size={13} /> Refresh</button>
          <button className="secondary-button" onClick={onBrowse}><Download size={13} /> Find on Modrinth</button>
          <button className="primary-button" onClick={() => setForm({ index: null, name: "", ip: "" })}><Plus size={13} /> Add server</button>
        </div>
      </div>
      {error && <div className="instance-error">{error}</div>}
      {form && <div className="server-form">
        <input autoFocus placeholder="Name (optional)" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        <input placeholder="Address, e.g. play.example.com:25565" value={form.ip} onChange={(event) => setForm({ ...form, ip: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") void submitForm(); }} />
        <button className="primary-button" onClick={() => void submitForm()} disabled={!form.ip.trim()}><Check size={13} /> Save</button>
        <button className="secondary-button" onClick={() => setForm(null)}>Cancel</button>
      </div>}
      {loading ? <div className="data-dir-note"><LoaderCircle className="spin" size={13} /> Reading servers…</div>
        : servers.length ? <ul className="server-list">
          {servers.map((server, index) => {
            const status = statuses[server.ip];
            return <li key={`${server.ip}-${index}`} className="server-row">
              <div className="server-icon">{server.icon ? <img src={server.icon} alt="" /> : <Server size={20} />}</div>
              <div className="server-info">
                <strong>{server.name}</strong>
                <span className="server-ip">{server.ip}</span>
                {status && status !== "loading" && status.online && status.motd && <span className="server-motd">{status.motd}</span>}
              </div>
              <div className="server-status">
                {!status || status === "loading" ? <span className="server-pill checking"><LoaderCircle className="spin" size={11} /> checking</span>
                  : status.online ? <span className="server-pill online">● {status.players}/{status.maxPlayers} · {status.latencyMs} ms{status.version ? ` · ${status.version}` : ""}</span>
                  : <span className="server-pill offline">● {status.error ?? "Offline"}</span>}
              </div>
              <div className="server-actions">
                <button className="server-play" title={`Launch and join ${server.name}`} disabled={launching} onClick={() => onPlay(server.ip)}><Play size={13} /></button>
                <button title="Move up" disabled={index === 0} onClick={() => void move(index, -1)}><ArrowUp size={13} /></button>
                <button title="Move down" disabled={index === servers.length - 1} onClick={() => void move(index, 1)}><ArrowDown size={13} /></button>
                <button title="Copy address" onClick={() => void navigator.clipboard.writeText(server.ip).catch(() => {})}><Copy size={13} /></button>
                <button title="Edit" onClick={() => setForm({ index, name: server.name, ip: server.ip })}><Pencil size={13} /></button>
                <button title="Remove" className="danger-action" onClick={() => void remove(index)}><Trash2 size={13} /></button>
              </div>
            </li>;
          })}
        </ul>
        : <p className="data-dir-note">No servers in this instance yet. Add one, or find a server on Modrinth.</p>}
    </div>
  );
}


function CheckTab({ instance }: { instance: Instance }) {
  const loadInstances = useInstanceStore((state) => state.loadInstances);
  const [report, setReport] = useState<CheckReport | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [plan, setPlan] = useState<UpgradePlan | null>(null);
  const [planning, setPlanning] = useState<string | null>(null);
  const [disableBlockers, setDisableBlockers] = useState(true);
  const [applying, setApplying] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const canUpgrade = ["fabric", "quilt"].includes(instance.loader.toLowerCase());

  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));

  const run = async () => {
    setRunning(true); setError(null); setDone(null); setPlan(null); setExpanded(null);
    try { setReport(await InstanceCheckService.run(instance, setStatus)); }
    catch (reason) { fail(reason); }
    finally { setRunning(false); setStatus(""); }
  };

  const makePlan = async (version: string) => {
    if (!report) return;
    setPlanning(version); setError(null); setPlan(null);
    try { setPlan(await InstanceCheckService.plan(instance, report, version, setStatus)); }
    catch (reason) { fail(reason); }
    finally { setPlanning(null); setStatus(""); }
  };

  const apply = async () => {
    if (!plan) return;
    const note = `Upgrade "${instance.name}" to Minecraft ${plan.version}?\n\n• ${plan.updates.length} mods will be replaced with builds for ${plan.version}\n• ${plan.blockers.length} mods have no build${disableBlockers && plan.blockers.length ? " and will be switched off" : ""}\n• The mods folder is backed up first.`;
    if (!window.confirm(note)) return;
    setApplying(true); setError(null);
    try {
      const backup = await InstanceCheckService.upgrade(instance, plan, disableBlockers, setStatus);
      setDone(`Done. Minecraft ${plan.version} is set, mods updated. Backup of the old mods: ${backup}. The game files download on the next launch.`);
      setReport(null); setPlan(null);
      await loadInstances();
    } catch (reason) { fail(reason); }
    finally { setApplying(false); setStatus(""); }
  };

  const installMissing = async (item: MissingDependency) => {
    setInstalling(item.modId); setError(null);
    try {
      await InstanceCheckService.installMissing(instance, item);
      setReport((current) => current ? { ...current, missing: current.missing.filter((m) => m.modId !== item.modId) } : current);
    } catch (reason) { fail(reason); }
    finally { setInstalling(null); }
  };

  return (
    <div className="check-tab">
      <div className="files-heading">
        <h3>Check instance</h3>
        <button className="primary-button" disabled={running || applying} onClick={() => void run()}>{running ? <LoaderCircle className="spin" size={14} /> : <ShieldCheck size={14} />} {report ? "Run again" : "Run check"}</button>
      </div>
      <p className="data-dir-note">Checks your mods against Modrinth: finds updates, mods other mods need but you don't have, and the newest Minecraft version that all your mods support. Nothing is changed until you confirm an upgrade.</p>
      {(running || planning || applying) && <div className="instance-meta launch-status-banner"><LoaderCircle className="spin" size={13} /> {status || "Working…"}</div>}
      {error && <div className="instance-error">{error}</div>}
      {done && <div className="instance-meta launch-status-banner">{done}</div>}

      {report && <>
        <div className="check-stats">
          <div><b>{report.identified}/{report.totalFiles}</b><span>mods found on Modrinth</span></div>
          <div className={report.updates.size ? "warn" : ""}><b>{report.updates.size}</b><span>updates available{report.updates.size ? " (Mods tab → Update all)" : ""}</span></div>
          <div className={report.missing.length ? "warn" : ""}><b>{report.missing.length}</b><span>required mods missing</span></div>
          <div><b>{report.best ?? "—"}</b><span>newest version all mods support</span></div>
        </div>

        {report.unknown.length > 0 && <details className="check-unknown"><summary><AlertTriangle size={13} /> {report.unknown.length} files not recognised (not from Modrinth) — they can't be checked</summary><ul>{report.unknown.map((name) => <li key={name}>{name}</li>)}</ul></details>}

        {report.missing.length > 0 && <section className="check-section">
          <h4>Missing required mods</h4>
          <p className="data-dir-note">Some of your mods declare these as required, but they aren't installed. The game may refuse to start without them.</p>
          <ul className="check-missing">
            {report.missing.map((item) => <li key={item.modId}>
              <div><b>{item.projectTitle ?? item.modId}</b><span>needed by {item.requiredBy.join(", ")}</span></div>
              {item.installable
                ? <button className="primary-button" disabled={installing === item.modId} onClick={() => void installMissing(item)}>{installing === item.modId ? <LoaderCircle className="spin" size={13} /> : <Download size={13} />} Install {item.installable.versionNumber}</button>
                : <span className="check-nobuild">{item.projectTitle ? `no build for ${instance.minecraftVersion}` : "not found on Modrinth — install it manually"}</span>}
            </li>)}
          </ul>
        </section>}

        <section className="check-section">
          <h4>Minecraft versions</h4>
          <p className="data-dir-note">Estimate from what each mod says it supports. “Check exactly” looks up a real build of every mod for that version.</p>
          <table className="files-table check-table">
            <thead><tr><th>Version</th><th>Mods supporting it</th><th /></tr></thead>
            <tbody>
              {report.rows.map((row) => {
                const current = row.version === instance.minecraftVersion;
                const full = row.blockers.length === 0;
                return <Fragment key={row.version}>
                  <tr className={current ? "selected" : ""}>
                    <td>{row.version} {current && <span className="check-badge">current</span>} {row.version === report.best && <span className="check-badge good">best</span>}</td>
                    <td><div className="check-bar"><i style={{ width: `${row.total ? (row.supported / row.total) * 100 : 0}%` }} className={full ? "full" : ""} /></div> {row.supported}/{row.total}{row.blockers.length > 0 && <button className="link-button" onClick={() => setExpanded(expanded === row.version ? null : row.version)}> {expanded === row.version ? "hide" : `${row.blockers.length} blocking`}</button>}</td>
                    <td>{!current && <button className="secondary-button" disabled={!!planning || applying} onClick={() => void makePlan(row.version)}>{planning === row.version ? <LoaderCircle className="spin" size={13} /> : <RefreshCw size={13} />} Check exactly</button>}</td>
                  </tr>
                  {expanded === row.version && <tr><td colSpan={3} className="check-blockers">Not available for {row.version}: {row.blockers.join(", ")}</td></tr>}
                </Fragment>;
              })}
            </tbody>
          </table>
        </section>

        {plan && <section className="check-section check-plan">
          <h4>Upgrade to Minecraft {plan.version}</h4>
          <ul>
            <li><b>{plan.updates.length}</b> mods will be replaced with builds for {plan.version}</li>
            <li><b>{plan.unchanged}</b> already work as they are</li>
            <li><b>{plan.blockers.length}</b> have no build for {plan.version}{plan.blockers.length > 0 && <>: {plan.blockers.map((item) => item.title).join(", ")}</>}</li>
          </ul>
          {plan.blockers.length > 0 && <label className="inline-check"><input type="checkbox" checked={disableBlockers} onChange={(event) => setDisableBlockers(event.target.checked)} /> Switch off mods that have no build (otherwise the game may crash)</label>}
          {canUpgrade
            ? <button className="primary-button" disabled={applying} onClick={() => void apply()}>{applying ? <LoaderCircle className="spin" size={14} /> : <ArrowUpCircle size={14} />} Upgrade instance to {plan.version}</button>
            : <p className="version-error">Automatic upgrade works for Fabric and Quilt instances. For {instance.loader}, use this list to update by hand.</p>}
        </section>}
      </>}
    </div>
  );
}
