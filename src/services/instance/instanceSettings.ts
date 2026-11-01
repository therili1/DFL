import { MemoryManager } from "../launcher/MemoryManager";

// Per-instance launch settings (memory, window size, extra JVM flags).
// Kept in the webview's localStorage, keyed by instance name, so every
// build remembers its own RAM instead of all of them sharing one default.
export type InstanceSettings = {
  ramMin: number;
  ramMax: number;
  width: number;
  height: number;
  javaArgs: string;
  // Custom Discord Rich Presence while this instance is running.
  discordEnabled: boolean;
  discordDetails: string; // top line, empty = default ("Грає у {instance}")
  discordState: string;   // second line, empty = default ("Minecraft {version}")
};

const KEY = "dfl.instanceSettings.v1";

function readAll(): Record<string, Partial<InstanceSettings>> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const DEFAULT_RAM_KEY = "dfl.defaultRamMb";

// Memory used by every instance that has no memory setting of its own.
export function getDefaultRam(): number {
  const info = MemoryManager.getInfo();
  try {
    const saved = Number(localStorage.getItem(DEFAULT_RAM_KEY));
    if (saved >= 512) return Math.min(saved, info.maximumMemoryMb);
  } catch { /* ignore */ }
  return info.recommendedMemoryMb;
}

export function setDefaultRam(mb: number) {
  try { localStorage.setItem(DEFAULT_RAM_KEY, String(Math.round(mb))); } catch { /* ignore */ }
}

export function defaultInstanceSettings(): InstanceSettings {
  return { ramMin: 512, ramMax: getDefaultRam(), width: 1280, height: 720, javaArgs: "", discordEnabled: true, discordDetails: "", discordState: "" };
}

export function getInstanceSettings(name: string): InstanceSettings {
  return { ...defaultInstanceSettings(), ...(readAll()[name] ?? {}) };
}

export function saveInstanceSettings(name: string, settings: InstanceSettings) {
  try {
    const all = readAll();
    all[name] = settings;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch (error) {
    console.warn("Could not save instance settings:", error);
  }
}

export function moveInstanceSettings(oldName: string, newName: string) {
  try {
    const all = readAll();
    if (all[oldName]) { all[newName] = all[oldName]; delete all[oldName]; localStorage.setItem(KEY, JSON.stringify(all)); }
  } catch { /* ignore */ }
}

// Fills {instance} {version} {loader} {player} in a custom presence line.
export function renderPresenceText(template: string, values: { instance: string; version: string; loader: string; player: string }): string {
  return template
    .replace(/\{instance\}/gi, values.instance)
    .replace(/\{version\}/gi, values.version)
    .replace(/\{loader\}/gi, values.loader)
    .replace(/\{player\}/gi, values.player)
    .trim()
    .slice(0, 128);
}
