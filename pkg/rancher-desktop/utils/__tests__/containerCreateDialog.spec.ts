// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import {
  ContainerCreateForm, containerCreateSpec, isFormValid, splitCommandLine, validateContainerCreateForm,
  validateContainerName, validateEnvName, validateMountSource, validateMountTarget, validatePort,
} from '@pkg/utils/containerCreateDialog';

function form(overrides: Partial<ContainerCreateForm> = {}): ContainerCreateForm {
  return {
    image:         'nginx',
    name:          '',
    command:       '',
    ports:         [],
    env:           [],
    mounts:        [],
    restartPolicy: 'no',
    start:         true,
    ...overrides,
  };
}

describe('splitCommandLine', () => {
  it.each([
    ['', []],
    ['   ', []],
    ['sh -c  "echo hi"', ['sh', '-c', 'echo hi']],
    [`echo 'a "b" \\c'`, ['echo', 'a "b" \\c']],
    ['echo "say \\"hi\\" \\\\ \\n"', ['echo', 'say "hi" \\ \\n']],
    ['echo a\\ b \\\'c', ['echo', 'a b', "'c"]],
    ["echo '' x", ['echo', '', 'x']],
    ['pre"mid"\'post\'', ['premidpost']],
  ])('splits %j into words', (text, words) => {
    expect(splitCommandLine(text)).toEqual({ words });
  });

  it.each(['echo "open', "echo 'open", 'echo "\\"'])('reports an unterminated quote in %j', (text) => {
    expect(splitCommandLine(text).error).toEqual('unterminatedQuote');
  });
});

describe('field checks', () => {
  it.each([
    ['', undefined],
    ['web_1.a-b', undefined],
    ['a', 'nameRule'],
    ['-web', 'nameRule'],
    ['web/1', 'nameRule'],
    ['taken', 'duplicateName'],
  ])('checks the container name %j', (name, error) => {
    expect(validateContainerName(name, ['taken'])).toEqual(error);
  });

  it.each([
    ['', 'required'],
    ['1', undefined],
    ['65535', undefined],
    ['0', 'port'],
    ['65536', 'port'],
    ['80.5', 'port'],
    ['-1', 'port'],
    ['http', 'port'],
  ])('checks the port %j', (port, error) => {
    expect(validatePort(port)).toEqual(error);
  });

  it.each([
    ['', 'required'],
    ['PATH_2', undefined],
    ['MY-VAR', 'envName'],
    ['A B', 'envName'],
  ])('checks the variable name %j', (name, error) => {
    expect(validateEnvName(name)).toEqual(error);
  });

  it.each([
    ['', 'required'],
    ['/Users/me/src', undefined],
    ['src', 'absoluteSource'],
    ['C:\\src', 'absoluteSource'],
    ['/Users/me/a,b', 'mountComma'],
    ['/Users/me/a:b', 'mountColon'],
  ])('checks the host folder %j on macOS and Linux', (source, error) => {
    expect(validateMountSource(source, 'darwin')).toEqual(error);
    expect(validateMountSource(source, 'linux')).toEqual(error);
  });

  it.each([
    ['C:\\Users\\me', undefined],
    ['d:/src', undefined],
    ['/home/me', 'windowsSource'],
    ['C:', 'windowsSource'],
    ['src', 'windowsSource'],
    ['C:\\a,b', 'mountComma'],
    ['C:\\a:b', 'mountColon'],
  ])('checks the host folder %j on Windows', (source, error) => {
    expect(validateMountSource(source, 'win32')).toEqual(error);
  });

  it.each([
    ['', 'required'],
    ['/src', undefined],
    ['src', 'absoluteTarget'],
    ['/a,b', 'mountComma'],
    ['/a:b', 'mountColon'],
  ])('checks the container path %j', (target, error) => {
    expect(validateMountTarget(target)).toEqual(error);
  });
});

describe('validateContainerCreateForm', () => {
  it('accepts a form with only an image', () => {
    expect(isFormValid(validateContainerCreateForm(form(), [], 'linux'))).toBe(true);
  });

  it('requires an image that is not only spaces', () => {
    const errors = validateContainerCreateForm(form({ image: '  ' }), [], 'linux');

    expect(errors.image).toEqual('required');
    expect(isFormValid(errors)).toBe(false);
  });

  it('reports an unterminated quote in the command', () => {
    expect(validateContainerCreateForm(form({ command: 'echo "hi' }), [], 'linux').command).toEqual('unterminatedQuote');
  });

  it('ignores rows whose text fields are all empty', () => {
    const errors = validateContainerCreateForm(form({
      ports:  [{ hostPort: '', containerPort: '', protocol: 'udp' }],
      env:    [{ name: '', value: '' }],
      mounts: [{ source: '', target: '', readOnly: true }],
    }), [], 'linux');

    expect(isFormValid(errors)).toBe(true);
  });

  it('checks every field of a partly filled row', () => {
    const errors = validateContainerCreateForm(form({
      ports:  [{ hostPort: '8080', containerPort: '', protocol: 'tcp' }],
      env:    [{ name: '', value: 'x' }],
      mounts: [{ source: '', target: '/src', readOnly: false }],
    }), [], 'linux');

    expect(errors.ports).toEqual([{ hostPort: undefined, containerPort: 'required' }]);
    expect(errors.env).toEqual([{ name: 'required' }]);
    expect(errors.mounts).toEqual([{ source: 'required', target: undefined }]);
    expect(isFormValid(errors)).toBe(false);
  });

  it('rejects a host port that an earlier row uses with the same protocol', () => {
    const errors = validateContainerCreateForm(form({
      ports: [
        { hostPort: '8080', containerPort: '80', protocol: 'tcp' },
        { hostPort: '8080', containerPort: '81', protocol: 'udp' },
        { hostPort: '08080', containerPort: '82', protocol: 'tcp' },
      ],
    }), [], 'linux');

    expect(errors.ports.map(row => row.hostPort)).toEqual([undefined, undefined, 'duplicateHostPort']);
  });

  it('rejects a variable that an earlier row sets', () => {
    const errors = validateContainerCreateForm(form({
      env: [{ name: 'A', value: '1' }, { name: 'B', value: '' }, { name: 'A', value: '2' }],
    }), [], 'linux');

    expect(errors.env.map(row => row.name)).toEqual([undefined, undefined, 'duplicateEnvName']);
  });

  it('checks mount sources by the platform it is given', () => {
    const mounts = [{ source: 'C:\\src', target: '/src', readOnly: false }];

    expect(validateContainerCreateForm(form({ mounts }), [], 'win32').mounts[0].source).toBeUndefined();
    expect(validateContainerCreateForm(form({ mounts }), [], 'darwin').mounts[0].source).toEqual('absoluteSource');
  });

  it('rejects the name of an existing container', () => {
    expect(validateContainerCreateForm(form({ name: 'web' }), ['web'], 'linux').name).toEqual('duplicateName');
  });
});

describe('containerCreateSpec', () => {
  it('sends only the image and state for a minimal form', () => {
    expect(containerCreateSpec(form({ image: ' nginx ' }))).toEqual({ image: 'nginx', state: 'running' });
  });

  it('creates the container stopped when it should not start', () => {
    expect(containerCreateSpec(form({ start: false })).state).toEqual('created');
  });

  it('sends the name, namespace, command words and restart policy when set', () => {
    expect(containerCreateSpec(form({
      name: 'web', command: 'sh -c "sleep 1"', restartPolicy: 'unless-stopped',
    }), 'k8s.io')).toEqual({
      image: 'nginx', state: 'running', name: 'web', namespace: 'k8s.io', args: ['sh', '-c', 'sleep 1'], restartPolicy: 'unless-stopped',
    });
  });

  it('merges port rows that share a container port and protocol', () => {
    const spec = containerCreateSpec(form({
      ports: [
        { hostPort: '8080', containerPort: '80', protocol: 'tcp' },
        { hostPort: '', containerPort: '', protocol: 'tcp' },
        { hostPort: '8081', containerPort: '080', protocol: 'tcp' },
        { hostPort: '5353', containerPort: '53', protocol: 'udp' },
        { hostPort: '8082', containerPort: '80', protocol: 'udp' },
      ],
    }));

    expect(spec.ports).toEqual([
      { name: '80/tcp', bindings: [{ hostIP: '', hostPort: '8080' }, { hostIP: '', hostPort: '8081' }] },
      { name: '53/udp', bindings: [{ hostIP: '', hostPort: '5353' }] },
      { name: '80/udp', bindings: [{ hostIP: '', hostPort: '8082' }] },
    ]);
  });

  it('sends variables and mounts, leaving out empty rows', () => {
    const spec = containerCreateSpec(form({
      env:    [{ name: 'A', value: '' }, { name: '', value: '' }, { name: 'B', value: 'x y' }],
      mounts: [{ source: '/Users/me/src', target: '/src', readOnly: true }, { source: '', target: '', readOnly: false }],
    }));

    expect(spec.env).toEqual({ A: '', B: 'x y' });
    expect(spec.mounts).toEqual([{ source: '/Users/me/src', target: '/src', readOnly: true }]);
    expect(spec).not.toHaveProperty('ports');
    expect(spec).not.toHaveProperty('args');
  });
});
