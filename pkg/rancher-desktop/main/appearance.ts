/**
 * Appearance for the main process: apply the App's theme to every window.
 */

import fs from 'fs';
import path from 'path';

import { app, nativeTheme } from 'electron';

import { getIpcMainProxy } from '@pkg/main/ipcMain';
import logging from '@pkg/utils/logging';

const console = logging.background;
const ipcMain = getIpcMainProxy(console);

let savedTheme: unknown;

function themeFilePath() {
  return path.join(app.getPath('userData'), 'theme');
}

function isValidTheme(theme: unknown): theme is typeof nativeTheme.themeSource {
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') {
    console.error(`Ignoring unknown theme ${ JSON.stringify(theme) }`);

    return false;
  }

  return true;
}

/**
 * Apply the theme saved by the last `appearance/theme-change`, so the windows
 * that open before any page reports the theme (the splash and the first app
 * window) already use it.  The theme setting is in the App, and the main
 * process can't read the App until the control plane runs.  The control plane
 * starts after the splash opens.
 */
export function applySavedTheme() {
  let theme: string;

  try {
    theme = fs.readFileSync(themeFilePath(), 'utf-8').trim();
  } catch (ex: any) {
    if (ex.code !== 'ENOENT') {
      console.error('Could not read the saved theme:', ex);
    }

    return;
  }
  if (isValidTheme(theme)) {
    nativeTheme.themeSource = theme;
    savedTheme = theme;
  }
}

function saveTheme(theme: string) {
  // Every window reports the theme when its preferences load, so most reports
  // repeat the saved theme.
  if (theme === savedTheme) {
    return;
  }
  savedTheme = theme;
  try {
    fs.writeFileSync(themeFilePath(), theme);
  } catch (ex) {
    console.error('Could not save the theme:', ex);
  }
}

/**
 * Listen for theme changes from the renderer.  Setting themeSource makes
 * `prefers-color-scheme` follow the theme in every renderer.
 */
export function initMainAppearance() {
  ipcMain.on('appearance/theme-change', (_event, theme) => {
    if (isValidTheme(theme)) {
      nativeTheme.themeSource = theme;
      saveTheme(theme);
    }
  });
}
