/**
 * Appearance for the main process: apply the App's theme to every window,
 * and tell every window whether to draw native-looking form controls.
 */

import fs from 'fs';
import path from 'path';

import { app, nativeTheme, systemPreferences } from 'electron';

import { getIpcMainProxy } from '@pkg/main/ipcMain';
import type { NativeControlsState } from '@pkg/typings/electron-ipc';
import logging from '@pkg/utils/logging';
import { send } from '@pkg/window';

const console = logging.background;
const ipcMain = getIpcMainProxy(console);

/**
 * The linear value of one sRGB channel, per the WCAG relative luminance formula.
 * @param channel The channel value, 0 to 255.
 */
function linearChannel(channel: number) {
  const value = channel / 255;

  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/**
 * The WCAG relative luminance of a `#rrggbb` color.
 */
export function relativeLuminance(color: string) {
  const [r, g, b] = [1, 3, 5].map(i => linearChannel(parseInt(color.substring(i, i + 2), 16)));

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The text color, black or white, that macOS draws on a default button filled
 * with `accent`.
 */
export function accentTextColor(accent: string) {
  // macOS draws black text only on yellow, whose relative luminance is about
  // 0.6.  Every other built-in accent stays below 0.4 and gets white text, even
  // where black would contrast more.
  return relativeLuminance(accent) > 0.5 ? '#000000' : '#ffffff';
}

/**
 * The focus ring color for each built-in accent, from AppKit's
 * `keyboardFocusIndicatorColor`.  `accents` lists the shades that
 * `getAccentColor` reports for the accent in light and dark mode.
 */
const focusRingColors = [
  { accents: ['#989898', '#8c8c8c'], light: '#99999eff', dark: '#c3c3c37f' },
  { accents: ['#e0383e', '#ff5257'], light: '#d321277f', dark: '#ff7a807f' },
  { accents: ['#f7821b'], light: '#ec70027f', dark: '#ffb33a7f' },
  { accents: ['#ffc726', '#ffc600'], light: '#f4b90e7f', dark: '#ffff1a7f' },
  { accents: ['#62ba46'], light: '#4eab307f', dark: '#8df56c7f' },
  { accents: ['#007aff'], light: '#0067f47f', dark: '#1aa9ff7f' },
  { accents: ['#953d96', '#a550a7'], light: '#8426857f', dark: '#dc78de7f' },
  { accents: ['#f74f9e'], light: '#ec398d7f', dark: '#ff77d47f' },
];

/**
 * The `#rrggbbaa` color of the keyboard focus ring for `accent`.  Electron
 * reports the color for the system's light or dark mode, even when the App's
 * theme picks the other mode.  So under a light or dark theme, look the color
 * up for the App's mode.
 */
export function focusRingColor(accent: string) {
  const known = focusRingColors.find(entry => entry.accents.includes(accent));

  if (nativeTheme.themeSource !== 'system' && known) {
    return nativeTheme.shouldUseDarkColors ? known.dark : known.light;
  }

  return systemPreferences.getColor('keyboard-focus-indicator').toLowerCase();
}

/**
 * Work out whether windows draw native controls, and in which colors.
 * Windows draw native controls only on macOS, and only for the `native`
 * control style.  Every other case gets classic controls.
 */
export function nativeControlsState(controlStyle: unknown, platform: NodeJS.Platform): NativeControlsState {
  if (controlStyle !== 'native' || platform !== 'darwin') {
    return {
      native: false, accent: '', accentText: '', focusRing: '',
    };
  }
  // getAccentColor returns RRGGBBAA; the alpha is always opaque for the accent.
  const accent = `#${ systemPreferences.getAccentColor().substring(0, 6).toLowerCase() }`;

  return {
    native: true, accent, accentText: accentTextColor(accent), focusRing: focusRingColor(accent),
  };
}

let controlStyle: unknown = 'classic';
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
 * Listen for appearance changes and requests from the renderer.  Setting
 * themeSource makes `prefers-color-scheme` follow the theme in every renderer.
 */
export function initMainAppearance() {
  ipcMain.on('appearance/theme-change', (_event, theme) => {
    if (isValidTheme(theme)) {
      nativeTheme.themeSource = theme;
      saveTheme(theme);
    }
  });
  ipcMain.on('appearance/control-style-change', (_event, style) => {
    controlStyle = style;
    send('appearance/native-controls', nativeControlsState(controlStyle, process.platform));
  });
  // The focus ring color depends on light or dark mode, which changes with the
  // theme setting and, under the system theme, with the system.
  nativeTheme.on('updated', () => {
    send('appearance/native-controls', nativeControlsState(controlStyle, process.platform));
  });
  // Windows call this when they load and whenever they gain focus.  Electron
  // doesn't report an accent color change on macOS, so the focus call is how
  // a window picks up a new accent color.  Each call reads the accent color
  // again.
  ipcMain.handle('appearance/get-native-controls', () => nativeControlsState(controlStyle, process.platform));
}
