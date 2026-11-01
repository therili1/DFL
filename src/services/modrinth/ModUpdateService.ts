import { invoke } from "@tauri-apps/api/core";
import { modrinthFetch } from "./ModrinthApi";
import { DownloadService } from "./DownloadService";
import { InstanceContentService } from "../instance/InstanceContentService";
import { InstanceFilesService, type FileCategory } from "../instance/InstanceFilesService";

export type FileUpdate = {
  filename: string; // current on-disk name
  newVersion: string;
  newFilename: string;
  url: string;
  size: number;
};

type FileHash = { filename: string; sha1: string };
type ApiVersion = {
  project_id?: string;
  version_number: string;
  files: Array<{ url: string; filename: string; primary: boolean; size: number; hashes?: { sha1?: string } }>;
};

export type UpdateCheckResult = {
  /** Files Modrinth recognised (by hash). Everything else is "Unknown". */
  known: Set<string>;
  updates: Map<string, FileUpdate>;
};

export const ModUpdateService = {
  // Modrinth project ids of everything already in the instance (matched by
  // file hash), so installing a mod doesn't download its dependencies twice.
  async installedProjectIds(name: string, category: FileCategory): Promise<Set<string>> {
    const hashes = await invoke<FileHash[]>("hash_instance_files", { name, category });
    if (!hashes.length) return new Set();
    const response = await modrinthFetch<Record<string, ApiVersion>>("/version_files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hashes: hashes.map((item) => item.sha1), algorithm: "sha1" }),
    });
    return new Set(Object.values(response).map((version) => version.project_id).filter((id): id is string => !!id));
  },

  // Identifies every file by SHA-1 and asks Modrinth for the newest build
  // that fits this instance's Minecraft version (and loader, for mods).
  async check(name: string, category: FileCategory, minecraftVersion: string, loader: string): Promise<UpdateCheckResult> {
    const hashes = await invoke<FileHash[]>("hash_instance_files", { name, category });
    const result: UpdateCheckResult = { known: new Set(), updates: new Map() };
    if (!hashes.length) return result;

    const filesBySha = new Map<string, string[]>();
    for (const item of hashes) filesBySha.set(item.sha1, [...(filesBySha.get(item.sha1) ?? []), item.filename]);

    const loaders = category === "mod" && loader && loader !== "Vanilla" ? [loader.toLowerCase()] : undefined;
    const response = await modrinthFetch<Record<string, ApiVersion>>("/version_files/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hashes: [...filesBySha.keys()], algorithm: "sha1", game_versions: [minecraftVersion], ...(loaders ? { loaders } : {}) }),
    });

    for (const [sha, version] of Object.entries(response)) {
      const names = filesBySha.get(sha) ?? [];
      const file = version.files.find((candidate) => candidate.primary) ?? version.files[0];
      for (const filename of names) {
        result.known.add(filename);
        if (file && file.hashes?.sha1 && file.hashes.sha1 !== sha) {
          result.updates.set(filename, { filename, newVersion: version.version_number, newFilename: file.filename, url: file.url, size: file.size });
        }
      }
    }
    return result;
  },

  // Downloads the new build, then removes the old file. A file that was
  // switched off stays switched off after the update.
  async apply(instanceName: string, gameDirectory: string, category: FileCategory, update: FileUpdate) {
    const wasDisabled = update.filename.endsWith(".disabled");
    await DownloadService.install(update.url, gameDirectory, category, update.newFilename, update.size);
    if (update.filename !== update.newFilename) await InstanceContentService.removeFile(instanceName, category, update.filename);
    if (wasDisabled) await InstanceFilesService.setEnabled(instanceName, category, update.newFilename, false);
  },
};
