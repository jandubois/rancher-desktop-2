import { parseDocument } from 'yaml';

import { limaVMTemplate, limaVMTemplateValues, parseLimaSize } from '../limaVMTemplate';

describe('limaVMTemplate', () => {
  it('writes every size', () => {
    expect(limaVMTemplate({ template: 'fedora', cpus: 2, memory: 4, disk: 120 }))
      .toEqual('base: template:fedora\ncpus: 2\nmemory: 4GiB\ndisk: 120GiB\n');
  });

  it('writes only the base without sizes', () => {
    expect(limaVMTemplate({ template: 'fedora' })).toEqual('base: template:fedora\n');
  });

  it('leaves out the sizes not given', () => {
    expect(limaVMTemplate({ template: 'ubuntu', memory: 8 })).toEqual('base: template:ubuntu\nmemory: 8GiB\n');
  });

  it('writes the form values into an overlay, keeping its comments, key order and other keys', () => {
    const overlay = '# my VM\nmounts: []\ncpus: 4 # plenty\nbase: template:fedora\nmemory: 4GiB\n';

    expect(limaVMTemplate({ template: 'docker', cpus: 2, memory: 4, disk: 50 }, overlay))
      .toEqual('# my VM\nmounts: []\ncpus: 2 # plenty\nbase: template:docker\nmemory: 4GiB\ndisk: 50GiB\n');
  });

  it('keeps the notation of a value that already equals the form\'s', () => {
    const overlay = 'base: template://fedora\ncpus: 2\nmemory: 8G\ndisk: 102400M\n';

    expect(limaVMTemplate({ template: 'fedora', cpus: 2, memory: 8, disk: 100 }, overlay)).toEqual(overlay);
  });

  it('brings back a key the user deleted', () => {
    expect(limaVMTemplate({ template: 'fedora', cpus: 2, memory: 4, disk: 100 }, 'cpus: 2\nmounts: []\n'))
      .toEqual('cpus: 2\nmounts: []\nbase: template:fedora\nmemory: 4GiB\ndisk: 100GiB\n');
  });

  it('leaves the text of the other keys alone', () => {
    const other = '# keep\nmode: 0755\nbig: 12345678901234567000\nname: \'single\'  # spaced\nlist: [ a,b ]\n';

    expect(limaVMTemplate({ template: 'fedora', cpus: 4 }, `base: template:fedora\n${ other }cpus: 2\n`))
      .toEqual(`base: template:fedora\n${ other }cpus: 4\n`);
  });

  it.each([
    ['a quoted value', 'cpus: "2" # quoted\nmounts: []\n', 'cpus: 4 # quoted\nmounts: []\n'],
    ['a missing key', 'mounts: []\n', 'mounts: []\ncpus: 4\n'],
    ['an empty overlay', '', 'cpus: 4\n'],
    ['an overlay without a trailing newline', 'mounts: []', 'mounts: []\ncpus: 4\n'],
    ['a key with no value', 'cpus:\nmounts: []\n', 'cpus: 4\nmounts: []\n'],
    ['a key with no value after a space', 'cpus: \nmounts: []\n', 'cpus: 4\nmounts: []\n'],
    ['a tagged value', 'cpus: !!int 2\nmounts: []\n', 'cpus: !!int 4\nmounts: []\n'],
  ])('writes into %s', (_, overlay, expected) => {
    expect(limaVMTemplate({ template: 'fedora', cpus: 4 }, `base: template:fedora\n${ overlay }`))
      .toEqual(`base: template:fedora\n${ expected }`);
  });

  const limits = {
    templates: { all: ['docker', 'fedora'] }, hostCpus: 8, hostMemoryGiB: 16, supportsSizes: true,
  };

  it.each([
    ['cpus:\nmounts: []\n', 'cpus: 4\nmounts: []\n'],
    ['cpus: \nmounts: []\n', 'cpus: 4\nmounts: []\n'],
    ['cpus: # c\nmounts: []\n', 'cpus: 4 # c\nmounts: []\n'],
    ['cpus: &a\nmounts: []\n', 'cpus: &a 4\nmounts: []\n'],
    ['cpus: !!int\nmounts: []\n', 'cpus: 4\nmounts: []\n'],
    ['cpus: !!null\nmounts: []\n', 'cpus: 4\nmounts: []\n'],
  ])('fills in a key with no value in %j', (overlay, expected) => {
    const result = limaVMTemplate({ template: 'fedora', cpus: 4 }, `base: template:fedora\n${ overlay }`);

    expect(result).toEqual(`base: template:fedora\n${ expected }`);
    expect(parseDocument(result).warnings).toEqual([]);
  });

  it.each([
    ['an indented root map', '  base: template:fedora\n  cpus: 2\n', 'base: template:fedora\ncpus: 2\nmemory: 8GiB\n'],
    ['a document-end marker', 'base: template:fedora\ncpus: 2\n...\n', 'base: template:fedora\ncpus: 2\nmemory: 8GiB\n...\n'],
    ['a document-start marker', '---\nbase: template:fedora\ncpus: 2\n', '---\nbase: template:fedora\ncpus: 2\nmemory: 8GiB\n'],
    ['an explicit key without a value', 'base: template:fedora\n? cpus\n', 'base: template:fedora\ncpus: 2\nmemory: 8GiB\n'],
  ])('adds a key to an overlay with %s', (_, overlay, expected) => {
    const result = limaVMTemplate({ template: 'fedora', cpus: 2, memory: 8 }, overlay);

    expect(result).toEqual(expected);
    expect(parseDocument(result).warnings).toEqual([]);
  });

  it('appends to an overlay that starts with a byte-order mark', () => {
    const overlay = '\uFEFFbase: template:fedora # keep "x"\nmounts: [ ]\n';

    expect(limaVMTemplate({ template: 'fedora', cpus: 4, memory: 8 }, overlay))
      .toEqual(`${ overlay }cpus: 4\nmemory: 8GiB\n`);
  });

  it('leaves out an explicit key with no value', () => {
    expect(limaVMTemplateValues('base: template:fedora\n? cpus\n', limits)).toEqual({ values: { template: 'fedora' } });
  });

  it('writes several changed keys without shifting each other', () => {
    expect(limaVMTemplate({ template: 'docker', cpus: 12, memory: 16 }, 'base: template:fedora\ncpus: 2\nmemory: 4GiB # m\n'))
      .toEqual('base: template:docker\ncpus: 12\nmemory: 16GiB # m\n');
  });

  it.each([
    ['a key missing from a flow-map root', '{base: template:fedora, cpus: 2}\n', '{ base: template:fedora, cpus: 4, memory: 8GiB }\n'],
    ['a block scalar', 'base: template:fedora\ncpus: |\n  2\nmemory: 8GiB\n', 'base: template:fedora\ncpus: 4\nmemory: 8GiB\n'],
  ])('rewrites the whole overlay for %s', (_, overlay, expected) => {
    expect(limaVMTemplate({ template: 'fedora', cpus: 4, memory: 8 }, overlay)).toEqual(expected);
  });
});

describe('parseLimaSize', () => {
  it.each(['4GiB', '4G', '4gb', '4 GiB', '4096M', '4294967296', '0.5 tib'])('reads %j', (value) => {
    expect(parseLimaSize(value)).toEqual(value === '0.5 tib' ? 2 ** 39 : 4 * 2 ** 30);
  });

  it('reads a YAML number as bytes', () => {
    expect(parseLimaSize(4096)).toEqual(4096);
  });

  it.each(['4XB', 'GiB', '-1G', '4  G', '4i', ''])('rejects %j', (value) => {
    expect(parseLimaSize(value)).toBeUndefined();
  });
});

describe('limaVMTemplateValues', () => {
  const limits = {
    templates: { all: ['docker', 'fedora'] }, hostCpus: 8, hostMemoryGiB: 16, supportsSizes: true,
  };

  it('reads the form values', () => {
    expect(limaVMTemplateValues('base: template:docker\ncpus: 4\nmemory: 8G\ndisk: 50GiB\nmounts: []\n', limits))
      .toEqual({ values: { template: 'docker', cpus: 4, memory: 8, disk: 50 } });
  });

  it('leaves out missing keys', () => {
    expect(limaVMTemplateValues('# nothing yet\n', limits)).toEqual({ values: {} });
  });

  it.each(['cpus:\n', 'cpus: ~\n', 'memory: null\n'])('leaves out a key with no value in %j', (overlay) => {
    expect(limaVMTemplateValues(`base: template:fedora\n${ overlay }`, limits)).toEqual({ values: { template: 'fedora' } });
  });

  it('accepts a template:// base', () => {
    expect(limaVMTemplateValues('base: template://fedora\n', limits)).toEqual({ values: { template: 'fedora' } });
  });

  it.each([
    ['a syntax error', 'base: [template:fedora\n'],
    ['a root that is not a mapping', '- base: template:fedora\n'],
  ])('reports %s', (_, overlay) => {
    expect(limaVMTemplateValues(overlay, limits)).toEqual({ reason: 'syntax' });
  });

  it.each([
    ['a base list', 'base:\n- template:fedora\n- ./extra.yaml\n', 'base', '[ template:fedora, ./extra.yaml ]'],
    ['a base path', 'base: ./my.yaml\n', 'base', './my.yaml'],
    ['an unknown template', 'base: "template:nope"\n', 'base', '"template:nope"'],
    ['fractional GiB', 'memory: 4.5GiB\n', 'memory', '4.5GiB'],
    ['memory above the slider', 'memory: 32GiB\n', 'memory', '32GiB'],
    ['memory below the slider', 'memory: 1GiB\n', 'memory', '1GiB'],
    ['CPUs above the slider', 'cpus: 9\n', 'cpus', '9'],
    ['CPUs below the slider', 'cpus: 1\n', 'cpus', '1'],
    ['non-integer CPUs', 'cpus: 2.5\n', 'cpus', '2.5'],
    ['a disk below 1 GiB', 'disk: 0GiB\n', 'disk', '0GiB'],
    ['a long value', `base: ${ 'x'.repeat(50) }\n`, 'base', `${ 'x'.repeat(39) }…`],
    ['a tag with no value', 'cpus: !!int\n', 'cpus', '!!int'],
    ['a local tag with no value', 'cpus: !cores\n', 'cpus', '!cores'],
  ])('reports %s', (_, overlay, key, value) => {
    expect(limaVMTemplateValues(overlay, limits)).toEqual({ reason: { key, value } });
  });

  it('reads and writes only base when the platform cannot set sizes', () => {
    const overlay = 'base: template:fedora\ncpus: 99\nmemory: lots\n';

    expect(limaVMTemplateValues(overlay, { ...limits, supportsSizes: false })).toEqual({ values: { template: 'fedora' } });
    expect(limaVMTemplate({ template: 'docker' }, overlay)).toEqual('base: template:docker\ncpus: 99\nmemory: lots\n');
  });
});
