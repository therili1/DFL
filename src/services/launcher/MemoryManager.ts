import { invoke, isTauri } from "@tauri-apps/api/core";

export type MemoryInfo = {
  systemMemoryMb: number;
  recommendedMemoryMb: number;
  maximumMemoryMb: number;
};

// Real physical RAM, read once at startup from the OS (see init()).
// navigator.deviceMemory is useless here: it is capped at 8 GB by the
// spec and is missing entirely in WebKitGTK, which used to make the
// launcher assume 4 GB on every Linux machine.
let cachedSystemMb = 0;

export const MemoryManager = {
  async init() {
    try {
      if (isTauri()) {
        const mb = await invoke<number>("get_system_memory_mb");
        if (mb > 0) cachedSystemMb = mb;
      }
    } catch (error) {
      console.warn("Could not read system memory:", error);
    }
  },
  getInfo(): MemoryInfo {
    const fallback = ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4) * 1024;
    const systemMemoryMb = Math.max(1024, Math.round(cachedSystemMb || fallback));
    const maximumMemoryMb = Math.floor(systemMemoryMb * 0.8);
    return {
      systemMemoryMb,
      recommendedMemoryMb: Math.min(4096, Math.max(1024, Math.floor(maximumMemoryMb * 0.5))),
      maximumMemoryMb,
    };
  },
  clamp(value: number, systemMemoryMb: number) {
    return Math.min(Math.floor(systemMemoryMb * 0.8), Math.max(512, Math.round(value)));
  },
};
