// A theme template/JS never calls a store or Tauri command directly --
// data-action clicks and theme.js bridge calls both funnel through
// ThemeTemplateRenderer/ThemeJsSandbox's fixed whitelists into here, and
// existing page components (Instances.tsx etc.) subscribe to the handful
// of events that concern them and run their OWN existing, already-vetted
// handlers (launch/rename/delete/...). This file is just the wire between
// "a theme asked for X" and "the real React logic that does X" -- it
// carries no capability of its own.

import type { ThemeAction } from "./themeTemplateTokens";

type Listener = (params: Record<string, string>) => void;

const listeners = new Map<ThemeAction, Set<Listener>>();

export function onThemeAction(action: ThemeAction, listener: Listener): () => void {
  if (!listeners.has(action)) listeners.set(action, new Set());
  listeners.get(action)!.add(listener);
  return () => listeners.get(action)?.delete(listener);
}

export function emitThemeAction(action: ThemeAction, params: Record<string, string>) {
  listeners.get(action)?.forEach((listener) => listener(params));
}
