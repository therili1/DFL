import { ProjectService, type Project } from "./ProjectService";
import { VersionService, type ModrinthVersion } from "./VersionService";

export type ResolvedDependency = { project: Project; version: ModrinthVersion };
export type UnresolvedDependency = { projectId: string; title?: string; reason: string };
export type DependencyResolution = {
  resolved: ResolvedDependency[];
  unresolved: UnresolvedDependency[];
  /** Optional dependencies that have a fitting build; offered unchecked. */
  optional: ResolvedDependency[];
  /** Titles of required dependencies that are already in the instance. */
  alreadyInstalled: string[];
};
export type ResolveOptions = {
  /** Modrinth project ids already present in the target instance. */
  installedProjectIds?: Set<string>;
  includeOptional?: boolean;
};

// Quilt can run Fabric mods, so a Fabric build is a valid answer on Quilt.
function acceptedLoaders(loader: string | undefined): string[] | undefined {
  if (!loader) return undefined;
  const lower = loader.toLowerCase();
  return lower === "quilt" ? ["quilt", "fabric"] : [lower];
}

function fits(item: ModrinthVersion, gameVersion: string | undefined, loaders: string[] | undefined): boolean {
  return (!gameVersion || item.game_versions.includes(gameVersion)) && (!loaders || item.loaders.some((l) => loaders.includes(l)));
}

type Build = { version: ModrinthVersion | null; hint?: string };

/**
 * Finds a build that really fits this Minecraft version + loader. The query
 * is filtered server-side (an unfiltered fetch of "every version ever" can
 * miss the right build for popular projects), and the answer is checked again
 * here. When nothing fits, `hint` says which Minecraft versions DO have a
 * build for the loader, so the user knows what's going on.
 */
async function findBuild(projectId: string, gameVersion: string | undefined, loader: string | undefined): Promise<Build> {
  const loaders = acceptedLoaders(loader);
  const list = await VersionService.list(projectId, gameVersion ? [gameVersion] : undefined, loaders);
  const exact = list.find((item) => fits(item, gameVersion, loaders));
  if (exact) return { version: exact };
  const everything = await VersionService.list(projectId, undefined, loaders).catch(() => [] as ModrinthVersion[]);
  const known = [...new Set(everything.flatMap((item) => item.game_versions))].slice(0, 4);
  return { version: null, hint: known.length ? `Є збірки для: ${known.join(", ")}` : undefined };
}

async function resolveRecursive(
  version: ModrinthVersion,
  gameVersion: string | undefined,
  loader: string | undefined,
  rootProjectId: string,
  options: ResolveOptions,
  visited: Set<string>,
  out: DependencyResolution,
  resolvedMap: Map<string, ResolvedDependency>,
  unresolvedMap: Map<string, UnresolvedDependency>,
): Promise<void> {
  const required = version.dependencies.filter((dep) => dep.dependency_type === "required" && dep.project_id);
  for (const dep of required) {
    const projectId = dep.project_id as string;
    if (projectId === rootProjectId || visited.has(projectId)) continue;
    visited.add(projectId);

    const project = await ProjectService.get(projectId).catch(() => null);
    if (options.installedProjectIds?.has(projectId)) {
      out.alreadyInstalled.push(project?.title ?? projectId);
      continue;
    }

    const loaders = acceptedLoaders(loader);
    let depVersion: ModrinthVersion | null = null;
    let hint: string | undefined;

    // The mod's author may pin an exact build. Use it only if it fits; a
    // pinned build for another Minecraft version used to be installed blindly.
    if (dep.version_id) {
      const pinned = await VersionService.get(dep.version_id).catch(() => null);
      if (pinned && fits(pinned, gameVersion, loaders)) depVersion = pinned;
    }
    if (!depVersion) {
      try {
        const build = await findBuild(projectId, gameVersion, loader);
        depVersion = build.version;
        hint = build.hint;
      } catch { /* reported below */ }
    }

    if (!depVersion) {
      unresolvedMap.set(projectId, {
        projectId,
        title: project?.title,
        reason: `Немає збірки для ${gameVersion ?? "будь-якої версії"}${loader ? ` / ${loader}` : ""}.${hint ? ` ${hint}.` : ""}`,
      });
      continue;
    }
    if (!project) {
      unresolvedMap.set(projectId, { projectId, reason: "Не вдалося завантажити відомості про проєкт." });
      continue;
    }
    resolvedMap.set(projectId, { project, version: depVersion });
    await resolveRecursive(depVersion, gameVersion, loader, rootProjectId, options, visited, out, resolvedMap, unresolvedMap);
  }
}

export const DependencyResolver = {
  resolveRequired: async (
    version: ModrinthVersion,
    rootProjectId: string,
    gameVersion?: string,
    loader?: string,
    options: ResolveOptions = {},
  ): Promise<DependencyResolution> => {
    const out: DependencyResolution = { resolved: [], unresolved: [], optional: [], alreadyInstalled: [] };
    const resolvedMap = new Map<string, ResolvedDependency>();
    const unresolvedMap = new Map<string, UnresolvedDependency>();
    const visited = new Set<string>([rootProjectId]);
    await resolveRecursive(version, gameVersion, loader, rootProjectId, options, visited, out, resolvedMap, unresolvedMap);

    if (options.includeOptional) {
      const optional = version.dependencies.filter((dep) => dep.dependency_type === "optional" && dep.project_id);
      for (const dep of optional) {
        const projectId = dep.project_id as string;
        if (projectId === rootProjectId || visited.has(projectId) || options.installedProjectIds?.has(projectId)) continue;
        visited.add(projectId);
        const [project, build] = await Promise.all([
          ProjectService.get(projectId).catch(() => null),
          findBuild(projectId, gameVersion, loader).catch(() => ({ version: null }) as Build),
        ]);
        if (project && build.version) out.optional.push({ project, version: build.version });
      }
    }

    out.resolved = Array.from(resolvedMap.values());
    out.unresolved = Array.from(unresolvedMap.values());
    return out;
  },
};
