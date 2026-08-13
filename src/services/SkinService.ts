import { invoke } from "@tauri-apps/api/core";
import type { Account } from "./accounts/OfflineAccount";

export type McSkin = { id: string; state: string; url: string; variant: string };
export type McProfile = { id: string; name: string; skins: McSkin[] };
export type SkinLibraryEntry = { id: string; name: string; variant: string; filePath: string; createdAt: string };

export const SkinService = {
  // Live look-up of what's actually active on Mojang right now -- not
  // just whatever this app last remembered.
  getProfile: (account: Account) => invoke<McProfile>("mc_profile_get", { account }),
  // Uploads the given local .png as the account's new active skin on
  // Mojang's servers -- every other player sees this, it's not local-only.
  uploadSkin: (account: Account, filePath: string, variant: "classic" | "slim") =>
    invoke<McProfile>("mc_skin_upload", { account, filePath, variant }),
  resetSkin: (account: Account) => invoke<void>("mc_skin_reset", { account }),

  // Local library -- Mojang only ever keeps one active skin, so "saved
  // skins you can switch back to" is something only this launcher tracks.
  listLibrary: () => invoke<SkinLibraryEntry[]>("skins_library_list"),
  addToLibrary: (sourcePath: string, name: string, variant: "classic" | "slim") =>
    invoke<SkinLibraryEntry>("skins_library_add", { sourcePath, name, variant }),
  removeFromLibrary: (id: string) => invoke<void>("skins_library_remove", { id }),
  browseSkinFile: () => invoke<string | null>("browse_skin_file"),
};
