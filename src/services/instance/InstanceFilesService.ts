import { invoke } from "@tauri-apps/api/core";

export type FileCategory = "mod" | "resourcepack" | "shader";

export type InstanceFileEntry = {
  filename: string;
  enabled: boolean;
  displayName: string;
  version?: string | null;
  modified: number;
  size: number;
  icon?: string | null;
  homepage?: string | null;
  isDir: boolean;
};

export const InstanceFilesService = {
  list: (name: string, category: FileCategory) => invoke<InstanceFileEntry[]>("list_instance_files", { name, category }),
  setEnabled: (name: string, category: FileCategory, filename: string, enabled: boolean) =>
    invoke<void>("set_instance_file_enabled", { name, category, filename, enabled }),
  browseImage: () => invoke<string | null>("browse_image_file"),
  setIcon: (name: string, sourcePath: string) => invoke<string>("set_instance_icon", { name, sourcePath }),
  readNotes: (name: string) => invoke<string>("read_instance_notes", { name }),
  writeNotes: (name: string, notes: string) => invoke<void>("write_instance_notes", { name, notes }),
};
