import { invoke } from "@tauri-apps/api/core";
import { modrinthFetch } from "./ModrinthApi";
import { VersionService, type ModrinthVersion } from "./VersionService";
import { DownloadService } from "./DownloadService";
import { ModUpdateService, type UpdateCheckResult } from "./ModUpdateService";
import { InstanceContentService } from "../instance/InstanceContentService";
import { InstanceFilesService } from "../instance/InstanceFilesService";
import type { Instance } from "../InstanceManager";

type FileHash = { filename: string; sha1: string };
type ApiVersion = { project_id?: string; version_number: string };
type ApiProject = { id: string; slug: string; title: string; icon_url?: string | null; game_versions: string[]; loaders: string[] };

export type MissingDependency = { modId: string; requiredBy: string[]; projectTitle?: string; projectSlug?: string; installable?: { url: string; filename: string; size: number; versionNumber: string } | null };

export type CompatRow = { version: string; supported: number; total: number; blockers: string[] };

export type CheckReport = {
  totalFiles: number;
  identified: number;
  unknown: string[];
  updates: UpdateCheckResult["updates"];
  rows: CompatRow[];
  /** Highest version every identified mod claims to support (null if none). */
  best: string | null;
  missing: MissingDependency[];
  projects: ApiProject[];
  fileProjects: Map<string, string>; // filename -> project id
  fileHashes: Map<string, string>; // filename -> sha1
};

export type UpgradePlan = {
  version: string;
  updates: Array<{ filename: string; title: string; newFilename: string; url: string; size: number }>;
  unchanged: number;
  blockers: Array<{ filename: string; title: string }>;
};

// Quilt runs Fabric mods too.
const loaderIds = (loader: string) => (loader.toLowerCase() === "quilt" ? ["quilt", "fabric"] : loader.toLowerCase() === "vanilla" ? undefined : [loader.toLowerCase()]);

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

const isRelease = (version: string) => /^\d+(\.\d+){1,2}$/.test(version);

async function inChunks<T, R>(items: T[], size: number, task: (chunk: T[]) => Promise<R[]>): Promise<R[]> {
  const result: R[] = [];
  for (let i = 0; i < items.length; i += size) result.push(...(await task(items.slice(i, i + size))));
  return result;
}

async function pool<T>(items: T[], concurrency: number, task: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item);
  }));
}

export const InstanceCheckService = {
  // Phase 1: identify mods, look for updates, build the per-version table.
  // Version support is estimated from each project's overall list of
  // supported versions (one cheap request per 100 mods); precise() then
  // double-checks a chosen version mod by mod.
  async run(instance: Instance, onStatus: (text: string) => void): Promise<CheckReport> {
    onStatus("Reading mod files…");
    const hashes = await invoke<FileHash[]>("hash_instance_files", { name: instance.name, category: "mod" });
    const enabled = hashes.filter((item) => !item.filename.endsWith(".disabled"));
    const fileHashes = new Map(enabled.map((item) => [item.filename, item.sha1]));

    onStatus("Identifying mods on Modrinth…");
    const known = enabled.length
      ? await modrinthFetch<Record<string, ApiVersion>>("/version_files", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hashes: enabled.map((item) => item.sha1), algorithm: "sha1" }),
        })
      : {};
    const fileProjects = new Map<string, string>();
    for (const item of enabled) {
      const found = known[item.sha1];
      if (found?.project_id) fileProjects.set(item.filename, found.project_id);
    }
    const unknown = enabled.filter((item) => !fileProjects.has(item.filename)).map((item) => item.filename);

    onStatus("Looking for newer versions…");
    const updateResult = await ModUpdateService.check(instance.name, "mod", instance.minecraftVersion, instance.loader).catch(() => ({ known: new Set<string>(), updates: new Map() }) as UpdateCheckResult);

    onStatus("Comparing supported Minecraft versions…");
    const projectIds = [...new Set(fileProjects.values())];
    const projects = await inChunks(projectIds, 100, (chunk) =>
      modrinthFetch<ApiProject[]>(`/projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`));

    const wanted = loaderIds(instance.loader);
    const usable = projects.filter((project) => !wanted || project.loaders.some((l) => wanted.includes(l)) || project.loaders.length === 0);
    const candidates = [...new Set([...projects.flatMap((p) => p.game_versions), instance.minecraftVersion])]
      .filter(isRelease)
      .sort((a, b) => compareVersions(b, a))
      .slice(0, 14);
    const rows: CompatRow[] = candidates.map((version) => {
      const blockers = usable.filter((project) => !project.game_versions.includes(version)).map((project) => project.title);
      const loaderMissing = projects.filter((project) => !usable.includes(project)).map((project) => project.title);
      const all = [...blockers, ...loaderMissing];
      return { version, supported: projects.length - all.length, total: projects.length, blockers: all };
    });
    const best = rows.find((row) => row.blockers.length === 0)?.version ?? null;

    onStatus("Checking for missing required mods…");
    let missing: MissingDependency[] = [];
    if (["fabric", "quilt"].includes(instance.loader.toLowerCase())) {
      missing = await invoke<MissingDependency[]>("find_missing_mod_dependencies", { name: instance.name }).catch(() => []);
      missing = await InstanceCheckService.resolveMissing(missing, instance);
    }

    return { totalFiles: enabled.length, identified: fileProjects.size, unknown, updates: updateResult.updates, rows, best, missing, projects, fileProjects, fileHashes };
  },

  // A missing mod id usually equals its Modrinth slug; look it up and find a
  // build that fits this instance.
  async resolveMissing(missing: MissingDependency[], instance: Instance): Promise<MissingDependency[]> {
    const loaders = loaderIds(instance.loader);
    await pool(missing, 4, async (item) => {
      try {
        const project = await modrinthFetch<{ id: string; slug: string; title: string }>(`/project/${encodeURIComponent(item.modId)}`);
        item.projectTitle = project.title;
        item.projectSlug = project.slug;
        const versions = await VersionService.list(project.id, [instance.minecraftVersion], loaders);
        const file = versions[0]?.files.find((f) => f.primary) ?? versions[0]?.files[0];
        item.installable = versions[0] && file ? { url: file.url, filename: file.filename, size: file.size, versionNumber: versions[0].version_number } : null;
      } catch { item.installable = null; }
    });
    return missing;
  },

  async installMissing(instance: Instance, item: MissingDependency) {
    if (!item.installable) throw new Error("No compatible build found.");
    await DownloadService.install(item.installable.url, instance.gameDirectory || "", "mod", item.installable.filename, item.installable.size);
  },

  // Phase 2: for one chosen Minecraft version, find a real build of every
  // identified mod (this is the exact answer, unlike the estimate above).
  async plan(instance: Instance, report: CheckReport, targetVersion: string, onStatus: (text: string) => void): Promise<UpgradePlan> {
    const loaders = loaderIds(instance.loader);
    const titleById = new Map(report.projects.map((project) => [project.id, project.title]));
    const entries = [...report.fileProjects.entries()];
    const plan: UpgradePlan = { version: targetVersion, updates: [], unchanged: 0, blockers: [] };
    let done = 0;
    await pool(entries, 5, async ([filename, projectId]) => {
      const title = titleById.get(projectId) ?? filename;
      let versions: ModrinthVersion[] = [];
      try { versions = await VersionService.list(projectId, [targetVersion], loaders); } catch { /* treated as blocker */ }
      const build = versions[0];
      const file = build?.files.find((f) => f.primary) ?? build?.files[0];
      if (!build || !file) plan.blockers.push({ filename, title });
      else if (file.hashes?.sha1 && file.hashes.sha1 === report.fileHashes.get(filename)) plan.unchanged += 1;
      else plan.updates.push({ filename, title, newFilename: file.filename, url: file.url, size: file.size });
      done += 1;
      onStatus(`Checking ${targetVersion}: ${done}/${entries.length}`);
    });
    plan.updates.sort((a, b) => a.title.localeCompare(b.title));
    plan.blockers.sort((a, b) => a.title.localeCompare(b.title));
    return plan;
  },

  // Applies a plan: back up mods, switch the instance's Minecraft version,
  // replace mods with the new builds and switch off those with none.
  async upgrade(instance: Instance, plan: UpgradePlan, disableBlockers: boolean, onStatus: (text: string) => void) {
    onStatus("Backing up the mods folder…");
    const backup = await invoke<string>("backup_instance_folder", { name: instance.name, folder: "mods" });
    onStatus(`Switching to Minecraft ${plan.version}…`);
    await invoke("set_instance_version", { name: instance.name, minecraftVersion: plan.version });
    let index = 0;
    for (const item of plan.updates) {
      index += 1;
      onStatus(`Updating mods ${index}/${plan.updates.length}: ${item.title}`);
      await DownloadService.install(item.url, instance.gameDirectory || "", "mod", item.newFilename, item.size);
      if (item.filename !== item.newFilename) await InstanceContentService.removeFile(instance.name, "mod", item.filename);
    }
    if (disableBlockers) {
      for (const item of plan.blockers) {
        onStatus(`Switching off ${item.title}…`);
        await InstanceFilesService.setEnabled(instance.name, "mod", item.filename, false);
      }
    }
    return backup;
  },
};
