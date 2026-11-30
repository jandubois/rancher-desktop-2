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
    app:         { getPath: jest.fn(() => userData) },
    nativeTheme: {},
  },
  '@pkg/utils/logging': { default: { background: { error: logError } } },
  '@pkg/main/ipcMain':  {
    getIpcMainProxy: jest.fn(() => ({ on: onIPCMainProxy })),
  },
});

const { applySavedTheme, initMainAppearance } = await import('@pkg/main/appearance');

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
