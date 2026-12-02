import fs from 'fs';
import path from 'path';

import { IntlMessageFormat } from 'intl-messageformat';
import yaml from 'yaml';

const dir = path.join(process.cwd(), 'pkg/rancher-desktop/assets/translations');

describe.each(fs.readdirSync(dir).filter(f => f.endsWith('.yaml')))('%s', (file) => {
  const band = yaml.parse(fs.readFileSync(path.join(dir, file), 'utf-8')).systemPreferences.band;

  it.each(['reserved', 'running', 'stopped'])('rounds the %s memory size', (kind) => {
    const text = new IntlMessageFormat(band[kind].memory, file.replace('.yaml', '')).format({ size: 3.876953125 });

    expect(text).toMatch(/3[.,]9/);
    expect(text).not.toContain('3.87');
  });
});
