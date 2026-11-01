import { modrinthFetch } from "./ModrinthApi";
export type Project = { project_id: string; slug: string; title: string; description: string; project_type: string; downloads: number; followers: number; icon_url?: string; author: string; categories: string[]; versions: string[]; license?: { id: string; name: string } };
// Search hits call the id "project_id", but GET /project/{id} calls it "id".
// Normalise so callers (e.g. the dependency picker, which keys checkboxes on
// project_id) always get a real value.
export const ProjectService = {
  get: async (id: string) => {
    const raw = await modrinthFetch<Project & { id?: string }>(`/project/${encodeURIComponent(id)}`);
    return { ...raw, project_id: raw.project_id ?? raw.id ?? id } as Project;
  },
};