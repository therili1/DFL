import { invoke } from "@tauri-apps/api/core";

export type ServerEntry = {
  name: string;
  ip: string;
  icon?: string | null;
  sourceIndex?: number | null;
};

export type ServerStatus = {
  online: boolean;
  players: number;
  maxPlayers: number;
  version: string;
  motd: string;
  latencyMs: number;
  error?: string | null;
};

export const InstanceServersService = {
  list: (name: string) => invoke<ServerEntry[]>("list_instance_servers", { name }),
  save: (name: string, servers: ServerEntry[]) => invoke<void>("save_instance_servers", { name, servers }),
  ping: (address: string) => invoke<ServerStatus>("ping_server", { address }),
};
