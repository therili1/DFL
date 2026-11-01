import { useEffect, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Check, Cpu, Download, FolderOpen, HardDrive, LoaderCircle, MessageCircle, Moon, Palette, RotateCcw, Search, Sparkles, Sun, Trash2, Upload } from "lucide-react";
import { JavaManager } from "../services/java/JavaManager";
import { useJavaStore } from "../stores/javaStore";
import { useThemeStore } from "../stores/themeStore";
import { useAccentStore, ACCENT_PRESETS } from "../stores/accentStore";
import { useDataDirectoryStore } from "../stores/dataDirectoryStore";
import { useAiHelperStore } from "../stores/aiHelperStore";
import { AssistantService } from "../services/ai/AssistantService";
import { JavaRuntime } from "../services/java/JavaRuntime";
import { getDefaultRam, setDefaultRam } from "../services/instance/instanceSettings";
import { MemoryManager } from "../services/launcher/MemoryManager";

export default function Settings() {
  const { isDark, toggleTheme } = useThemeStore();
  const { accent, setAccent } = useAccentStore();
  const { javaInstallations, selectedJava, loading, error, scanJava, addJava, removeJava, setDefaultJava, downloadJava } = useJavaStore();
  const { path: dataPath, loading: dataDirLoading, error: dataDirError, load: loadDataDirectory, browseAndSet: browseDataDirectory, reset: resetDataDirectory } = useDataDirectoryStore();
  const [minecraftVersion, setMinecraftVersion] = useState("1.21");
  const memory = MemoryManager.getInfo();
  const [geminiKeyInput, setGeminiKeyInput] = useState("");
  const [geminiKeySaved, setGeminiKeySaved] = useState(false);
  const [geminiKeySaving, setGeminiKeySaving] = useState(false);
  const [geminiKeyError, setGeminiKeyError] = useState<string | null>(null);
  const refreshAiHelper = useAiHelperStore((state) => state.refresh);
  const [aiHelperEnabled, setAiHelperEnabled] = useState(false);
  const [aiHelperSaving, setAiHelperSaving] = useState(false);
  const [discordPresenceEnabled, setDiscordPresenceEnabled] = useState(true);
  const [discordPresenceSaving, setDiscordPresenceSaving] = useState(false);
  useEffect(() => {
    invoke<boolean>("has_gemini_api_key").then(setGeminiKeySaved).catch(() => {});
    AssistantService.isEnabled().then(setAiHelperEnabled).catch(() => {});
    invoke<boolean>("get_discord_presence_enabled").then(setDiscordPresenceEnabled).catch(() => {});
  }, []);

  const toggleDiscordPresence = async (enabled: boolean) => {
    setDiscordPresenceEnabled(enabled);
    setDiscordPresenceSaving(true);
    try {
      await invoke("set_discord_presence_enabled", { enabled });
    } finally {
      setDiscordPresenceSaving(false);
    }
  };

  const toggleAiHelper = async (enabled: boolean) => {
    setAiHelperEnabled(enabled);
    setAiHelperSaving(true);
    try {
      await AssistantService.setEnabled(enabled);
      await refreshAiHelper();
    } finally {
      setAiHelperSaving(false);
    }
  };

  const saveGeminiKey = async () => {
    setGeminiKeyError(null);
    setGeminiKeySaving(true);
    try {
      await invoke("save_gemini_api_key", { apiKey: geminiKeyInput.trim() });
      setGeminiKeySaved(true);
      setGeminiKeyInput("");
      await refreshAiHelper();
    } catch (saveError) {
      setGeminiKeyError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setGeminiKeySaving(false);
    }
  };

  const clearGeminiKey = async () => {
    setGeminiKeyError(null);
    try {
      await invoke("save_gemini_api_key", { apiKey: "" });
      setGeminiKeySaved(false);
      await refreshAiHelper();
    } catch (clearError) {
      setGeminiKeyError(clearError instanceof Error ? clearError.message : String(clearError));
    }
  };


  const [ram, setRam] = useState(() => getDefaultRam());
  const [gpus, setGpus] = useState<string[]>([]);
  const [gpuPreference, setGpuPreference] = useState("auto");
  useEffect(() => {
    void (async () => {
      try {
        setGpus(await invoke<string[]>("list_gpus"));
        setGpuPreference(await invoke<string>("get_gpu_preference"));
      } catch (gpuError) { console.warn("GPU info unavailable:", gpuError); }
    })();
  }, []);
  const changeGpuPreference = async (value: string) => {
    setGpuPreference(value);
    try { await invoke("set_gpu_preference", { preference: value }); } catch (gpuError) { console.warn(gpuError); }
  };
  useEffect(() => { void scanJava(); }, [scanJava]);
  useEffect(() => { void loadDataDirectory(); }, [loadDataDirectory]);
  const browse = async () => { const path = await JavaManager.browse(); if (path) await addJava(path); };
  return <div className="settings-page"><div className="page-title"><span className="eyebrow">PREFERENCES</span><h1>Settings</h1><p>Configure Dream Future Launcher for your machine.</p></div>
    <section className="settings-card"><div className="setting-row"><div className="setting-icon"><HardDrive size={18} /></div><div style={{ flex: 1 }}><h3>Storage location</h3><p>Where instances, themes, Java runtimes, and accounts are stored. Defaults to your system's AppData/Local folder.</p>
      <div className="data-dir-row">
        <code className="data-dir-path">{dataDirLoading && !dataPath ? "Loading..." : dataPath}</code>
        <button className="secondary-button" onClick={() => void browseDataDirectory()} disabled={dataDirLoading}>{dataDirLoading ? <LoaderCircle className="spin" size={14} /> : <FolderOpen size={14} />} Change...</button>
        <button className="icon-action" title="Reset to default (AppData/Local)" onClick={() => void resetDataDirectory()} disabled={dataDirLoading}><RotateCcw size={15} /></button>
      </div>
      <p className="data-dir-note">Note: changing this only affects new data going forward — existing instances/themes/Java installs already on disk are not moved automatically.</p>
      {dataDirError && <div className="java-error">{dataDirError}</div>}
    </div></div></section>

    <section className="settings-card"><div className="setting-row"><div className="setting-icon"><Sparkles size={18} /></div><div style={{ flex: 1 }}><h3>AI assistant (Google AI Studio)</h3><p>Powers the "Generate with AI" button in Theme Maker. Bring your own free API key from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a> — it's stored locally and used only to call Google's API directly.</p>
      <div className="data-dir-row">
        <input type="password" placeholder={geminiKeySaved ? "•••••••••••••••• (saved)" : "Paste your Gemini API key"} value={geminiKeyInput} onChange={(event) => setGeminiKeyInput(event.target.value)} style={{ flex: 1 }} />
        <button className="secondary-button" onClick={() => void saveGeminiKey()} disabled={geminiKeySaving || !geminiKeyInput.trim()}>{geminiKeySaving ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} Save</button>
        {geminiKeySaved && <button className="icon-action" title="Remove saved key" onClick={() => void clearGeminiKey()}><Trash2 size={15} /></button>}
      </div>
      {geminiKeyError && <div className="java-error">{geminiKeyError}</div>}
      <label className="setting-checkbox-row">
        <input type="checkbox" checked={aiHelperEnabled} disabled={aiHelperSaving} onChange={(event) => void toggleAiHelper(event.target.checked)} />
        <span>Показати "AI Helper" в бічній панелі (загальна допомога по лаунчеру — інстанси, моди, Java, акаунти)</span>
      </label>
      {aiHelperEnabled && !geminiKeySaved && <p className="data-dir-note">Пункт з'явиться в сайдбарі, щойно збережеш API-ключ вище — вмикача самого по собі недостатньо.</p>}
    </div></div></section>

    <section className="settings-card"><div className="setting-row"><div className="setting-icon"><MessageCircle size={18} /></div><div style={{ flex: 1 }}><h3>Discord Rich Presence</h3><p>Показує в твоєму профілі Discord, що саме зараз відбувається в лаунчері — наприклад «Грає у (назва збірки)», «Редагує тему оформлення» чи «Переглядає маркетплейс». Працює лише через локальний Discord-клієнт на цьому ПК, нічого нікуди не надсилається.</p>
      <label className="setting-checkbox-row">
        <input type="checkbox" checked={discordPresenceEnabled} disabled={discordPresenceSaving} onChange={(event) => void toggleDiscordPresence(event.target.checked)} />
        <span>Показувати активність лаунчера в Discord</span>
      </label>
    </div></div></section>

    <section className="settings-card"><div className="setting-row"><div className="setting-icon"><Sun size={18} /></div><div><h3>Appearance</h3><p>Switch between a dark and light launcher theme.</p></div><button className="toggle" onClick={toggleTheme} aria-label="Toggle theme">{isDark ? <Moon size={15} /> : <Sun size={15} />}</button></div></section>

    <section className="settings-card"><div className="setting-row"><div className="setting-icon"><Palette size={18} /></div><div style={{ flex: 1 }}><h3>Accent color</h3><p>Choose the launcher's primary highlight color.</p>
      <div className="accent-picker">
        {ACCENT_PRESETS.map((preset) => (
          <button key={preset.color} className={`accent-swatch ${accent.toLowerCase() === preset.color.toLowerCase() ? "active" : ""}`} style={{ background: preset.color }} title={preset.name} aria-label={preset.name} onClick={() => setAccent(preset.color)} />
        ))}
        <div className="accent-custom">
          <input type="color" value={accent} onChange={(event) => setAccent(event.target.value)} title="Custom accent color" />
          <span>{accent.toUpperCase()}</span>
        </div>
      </div>
    </div></div></section>

    <section className="java-section"><div className="section-heading"><div><span className="eyebrow"><Cpu size={13} /> RUNTIMES</span><h2>Java Manager</h2><p className="section-description">Manage Java installations used by Minecraft instances. Downloaded runtimes are shared — one install per major version, reused by every instance instead of downloading per build.</p></div><div className="java-toolbar"><button className="secondary-button" onClick={() => void browse()}><FolderOpen size={14} /> Add manually</button><button className="primary-button" onClick={() => void scanJava()} disabled={loading}>{loading ? <LoaderCircle className="spin" size={14} /> : <Search size={14} />} Scan</button></div></div>
      {error && <div className="java-error">{error.replace("Error: ", "")}</div>}
      {!loading && !javaInstallations.length && !error && <div className="java-empty"><Cpu size={23} /><h3>No Java installations found</h3><p>Scan your computer or add a java executable manually.</p></div>}
       <div className="java-context"><label>Minecraft version<input value={minecraftVersion} onChange={(event) => setMinecraftVersion(event.target.value)} /></label><span>Required Java: <strong>Java {JavaRuntime.requiredFor(minecraftVersion)}</strong></span></div><div className="java-list">{javaInstallations.map((java) => { const compatible = JavaRuntime.compatible(java, minecraftVersion); return <article className={`java-card ${selectedJava?.path === java.path ? "default-java" : ""}`} key={java.path}><div className="java-icon"><Cpu size={20} /></div><div className="java-info"><div className="java-title"><h3>{java.vendor}</h3>{selectedJava?.path === java.path && <span className="default-pill"><Check size={11} /> DEFAULT</span>}<span className={`compatibility ${compatible ? "compatible" : "incompatible"}`}>{compatible ? "Compatible" : "Not compatible"}</span></div><p>{java.version} · {java.arch} · {java.runtime}</p><code>{java.path}</code></div><div className="java-actions">{selectedJava?.path !== java.path && compatible && <button onClick={() => setDefaultJava(java)}>Select</button>}{java.managed && <><button onClick={() => void JavaManager.openFolder(java.path)}><FolderOpen size={13} /></button><button className="icon-action" title="Delete runtime" onClick={() => void JavaManager.deleteRuntime(java.path)}><Trash2 size={15} /></button></>}</div></article>; })}</div>{!javaInstallations.some((java) => JavaRuntime.compatible(java, minecraftVersion)) && <button className="primary-button runtime-download" disabled={loading} onClick={() => void downloadJava(JavaRuntime.requiredFor(minecraftVersion))}><Download size={15} /> Download Java {JavaRuntime.requiredFor(minecraftVersion)}</button>}
     </section><section className="settings-card memory-card"><div className="setting-row"><div className="setting-icon"><Cpu size={18} /></div><div className="memory-setting"><h3>Default memory</h3><p>Used by instances that have no memory set of their own (change per instance in its Settings tab). {ram} MB · Maximum {memory.maximumMemoryMb} MB · System {memory.systemMemoryMb} MB</p><input type="range" min="512" max={memory.maximumMemoryMb} step="256" value={ram} onChange={(event) => { const value = Number(event.target.value); setRam(value); setDefaultRam(value); }} /></div></div></section><section className="settings-card gpu-card"><div className="setting-row"><div className="setting-icon"><Cpu size={18} /></div><div className="memory-setting"><h3>Graphics card</h3><p>Which GPU Minecraft runs on. {gpus.length ? `Detected: ${gpus.join(" · ")}` : "No GPUs detected."}</p><select value={gpuPreference} onChange={(event) => void changeGpuPreference(event.target.value)}><option value="auto">Automatic (system decides)</option><option value="discrete">Discrete GPU (high performance)</option><option value="integrated">Integrated GPU (power saving)</option></select></div></div></section>
  </div>;
}