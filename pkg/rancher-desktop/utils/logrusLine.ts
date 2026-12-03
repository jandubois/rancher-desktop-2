// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

/**
 * The ANSI SGR colour of each logrus level, as logrus's text formatter colours it.
 */
const levelColors: Record<string, string> = {
  trace: '2;37', debug: '2;36', info: '36', warning: '33', warn: '33', error: '31', fatal: '31', panic: '31',
};

/**
 * Format a field value. A string stays bare when logrus's text formatter would
 * leave it bare, and is quoted otherwise. Any other value becomes JSON.
 */
function formatValue(value: unknown): string {
  if (typeof value === 'string') {
    return /^[A-Za-z0-9._/@^+-]*$/.test(value) ? value : JSON.stringify(value);
  }
  return JSON.stringify(value);
}

/**
 * Format a line of logrus JSON output, such as a Lima host agent log line, as
 * `<time> <LEVEL> <msg> key=value...` with the level coloured. A line that is
 * not a JSON object with string `time`, `level` and `msg` comes back unchanged.
 */
export function formatLogrusLine(line: string): string {
  let entry: unknown;

  try {
    entry = JSON.parse(line);
  } catch {
    return line;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return line;
  }
  const { time, level, msg, ...fields } = entry as Record<string, unknown>;

  if (typeof time !== 'string' || typeof level !== 'string' || typeof msg !== 'string') {
    return line;
  }
  const label = level === 'warning' ? 'WARN' : level.toUpperCase();
  const color = levelColors[level];
  const coloured = color ? `\x1b[${ color }m${ label }\x1b[0m` : label;
  const padding = ' '.repeat(Math.max(0, 5 - label.length));
  const rest = Object.keys(fields).sort().map(key => ` ${ key }=${ formatValue(fields[key]) }`).join('');

  return `${ time } ${ coloured }${ padding } ${ msg }${ rest }`;
}
