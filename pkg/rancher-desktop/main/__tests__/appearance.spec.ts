import fs from 'fs';
import os from 'os';
import path from 'path';

import { jest } from '@jest/globals';

import mockModules from '@pkg/utils/testUtils/mockModules';

const onIPCMainProxy = jest.fn((event: unknown, cb: (event: unknown, theme: unknown) => void) => {});
const logError = jest.fn();
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-appearance-'));
const themeFile = path.join(userData, 'theme');

const modules = mockModules({
  electron: {
    app:               { getPath: jest.fn(() => userData) },
    nativeTheme:       {},
    systemPreferences: { getAccentColor: jest.fn(() => '0a5fffff') },
  },
  '@pkg/utils/logging': { default: { background: { error: logError } } },
  '@pkg/main/ipcMain':  {
    getIpcMainProxy: jest.fn(() => ({ on: onIPCMainProxy, handle: jest.fn() })),
  },
  '@pkg/window': { send: jest.fn() },
});

const {
  accentTextColor, applySavedTheme, initMainAppearance, nativeControlsState,
} = await import('@pkg/main/appearance');

afterAll(() => {
  fs.rmSync(userData, { recursive: true, force: true });
});

describe('main-process appearance', () => {
  initMainAppearance();
  const nativeTheme = modules.electron.nativeTheme as { themeSource?: string };
  const onThemeChange = onIPCMainProxy.mock.calls.find(args => args[0] === 'appearance/theme-change')![1];

  it('applies a valid theme', () => {
    onThemeChange({}, 'dark');
    expect(nativeTheme.themeSource).toBe('dark');
    onThemeChange({}, 'system');
    expect(nativeTheme.themeSource).toBe('system');
  });

  it('ignores an unknown theme', () => {
    onThemeChange({}, 'light');
    onThemeChange({}, 'sepia');
    expect(nativeTheme.themeSource).toBe('light');
    expect(logError).toHaveBeenCalledWith('Ignoring unknown theme "sepia"');
  });

  describe('saved theme', () => {
    beforeEach(() => {
      logError.mockClear();
    });

    it('applies a saved theme', () => {
      fs.writeFileSync(themeFile, 'light\n');
      nativeTheme.themeSource = 'system';
      applySavedTheme();
      expect(nativeTheme.themeSource).toBe('light');
    });

    it('keeps the current theme when none is saved', () => {
      fs.rmSync(themeFile, { force: true });
      nativeTheme.themeSource = 'system';
      applySavedTheme();
      expect(nativeTheme.themeSource).toBe('system');
      expect(logError).not.toHaveBeenCalled();
    });

    it('ignores a saved value that is not a theme', () => {
      fs.writeFileSync(themeFile, 'sepia');
      nativeTheme.themeSource = 'system';
      applySavedTheme();
      expect(nativeTheme.themeSource).toBe('system');
      expect(logError).toHaveBeenCalledWith('Ignoring unknown theme "sepia"');
    });

    it('saves a theme change', () => {
      onThemeChange({}, 'light');
      onThemeChange({}, 'dark');
      expect(fs.readFileSync(themeFile, 'utf-8')).toBe('dark');
    });

    it('does not save an unchanged theme again', () => {
      onThemeChange({}, 'light');
      const writeFile = jest.spyOn(fs, 'writeFileSync');

      onThemeChange({}, 'light');
      expect(writeFile).not.toHaveBeenCalled();
      writeFile.mockRestore();
    });
  });
});

describe('accentTextColor', () => {
  // The text color that macOS draws on a default button under each built-in
  // accent color, in light and dark mode.
  it.each([
    ['graphite', '#989898', '#ffffff'],
    ['graphite', '#8c8c8c', '#ffffff'],
    ['red', '#e0383e', '#ffffff'],
    ['red', '#ff5257', '#ffffff'],
    ['orange', '#f7821b', '#ffffff'],
    ['yellow', '#ffc726', '#000000'],
    ['yellow', '#ffc600', '#000000'],
    ['green', '#62ba46', '#ffffff'],
    ['blue', '#007aff', '#ffffff'],
    ['purple', '#953d96', '#ffffff'],
    ['purple', '#a550a7', '#ffffff'],
    ['pink', '#f74f9e', '#ffffff'],
  ])('matches macOS on %s %s', (_name, accent, text) => {
    expect(accentTextColor(accent)).toBe(text);
  });
});

describe('nativeControlsState', () => {
  it('uses the accent color, without its alpha, for native controls on macOS', () => {
    expect(nativeControlsState('native', 'darwin')).toEqual({ native: true, accent: '#0a5fff', accentText: '#ffffff' });
  });

  it('draws classic controls on other platforms and for other styles', () => {
    const classic = { native: false, accent: '', accentText: '' };

    expect(nativeControlsState('native', 'linux')).toEqual(classic);
    expect(nativeControlsState('classic', 'darwin')).toEqual(classic);
    expect(nativeControlsState('bogus', 'darwin')).toEqual(classic);
  });
});
