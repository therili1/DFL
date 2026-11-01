import { invoke } from "@tauri-apps/api/core";

export type WorldInfo = { instanceName: string; worldName: string; path: string; icon?: string | null; lastPlayed: number; size: number };
export type ShotInfo = { instanceName: string; filename: string; path: string; modified: number; size: number };

export const InstanceLibraryService = {
  listWorlds: (instance?: string) => invoke<WorldInfo[]>("list_worlds", { instance: instance ?? null }),
  backupWorld: (instance: string, world: string) => invoke<string>("backup_world", { instance, world }),
  deleteWorld: (instance: string, world: string) => invoke<void>("delete_world", { instance, world }),
  listShots: (instance?: string) => invoke<ShotInfo[]>("list_screenshots", { instance: instance ?? null }),
  thumbnail: (path: string) => invoke<string>("screenshot_thumbnail", { path }),
  deleteShot: (path: string) => invoke<void>("delete_screenshot", { path }),
  openInFileManager: (path: string) => invoke<void>("open_in_file_manager", { path }),
};
