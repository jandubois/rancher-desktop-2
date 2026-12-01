// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

import * as RDDClient from '@rdd-client';

type ContainerCreateRequestSpec = RDDClient.IoRancherdesktopContainersV1alpha1ContainerCreateRequestSpec;
export type RestartPolicy = `${ RDDClient.IoRancherdesktopContainersV1alpha1ContainerCreateRequestSpecRestartPolicyEnum }`;
export type PortProtocol = 'tcp' | 'udp';

/** What the Create container dialog needs to show its form. */
export interface ContainerCreateDialogOptions {
  /** The containerd namespace that the page shows; absent on moby. */
  namespace?: string;
  /** Local image references to suggest. */
  images:     string[];
  /** Names of the containers in that namespace. */
  existing:   string[];
}

/** The values the Create container dialog returns; the `containerCreate` argument. */
export interface ContainerCreateDialogResult {
  spec: ContainerCreateRequestSpec;
}

/** The translation key of an invalid value's error. */
export type ContainerCreateDialogError =
  'required' | 'nameRule' | 'duplicateName' | 'unterminatedQuote' |
  'port' | 'duplicateHostPort' |
  'envName' | 'duplicateEnvName' |
  'windowsSource' | 'absoluteSource' | 'absoluteTarget' | 'mountComma' | 'mountColon';

export interface PortRow {
  hostPort:      string;
  containerPort: string;
  protocol:      PortProtocol;
}

export interface EnvRow {
  name:  string;
  value: string;
}

export interface MountRow {
  source:   string;
  target:   string;
  readOnly: boolean;
}

/** The values of the Create container form, as the user typed them. */
export interface ContainerCreateForm {
  image:         string;
  name:          string;
  command:       string;
  ports:         PortRow[];
  env:           EnvRow[];
  mounts:        MountRow[];
  restartPolicy: RestartPolicy;
  start:         boolean;
}

type RowErrors<T> = Partial<Record<keyof T, ContainerCreateDialogError>>;

/** The errors of a form; each row list has one entry per row. */
export interface ContainerCreateFormErrors {
  image?:   ContainerCreateDialogError;
  name?:    ContainerCreateDialogError;
  command?: ContainerCreateDialogError;
  ports:    RowErrors<PortRow>[];
  env:      RowErrors<EnvRow>[];
  mounts:   RowErrors<MountRow>[];
}

/** Docker's container name rule, `validContainerNamePattern` in moby's daemon/names. */
const containerName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/;

/** rdd's rule for environment variable names, from ContainerCreateRequestSpec's `env`. */
const envName = /^[a-zA-Z0-9_]+$/;

/** Check a new container's name; empty means rdd picks one. */
export function validateContainerName(name: string, existing: string[]): ContainerCreateDialogError | undefined {
  if (!name) {
    return undefined;
  }
  if (!containerName.test(name)) {
    return 'nameRule';
  }
  if (existing.includes(name)) {
    return 'duplicateName';
  }
}

/** Check that a port is a whole number from 1 to 65535. */
export function validatePort(port: string): ContainerCreateDialogError | undefined {
  if (!port) {
    return 'required';
  }
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return 'port';
  }
}

/** Check an environment variable's name. */
export function validateEnvName(name: string): ContainerCreateDialogError | undefined {
  if (!name) {
    return 'required';
  }
  if (!envName.test(name)) {
    return 'envName';
  }
}

/**
 * Whether `path` is an absolute path on a drive, such as `C:\Users`.
 * isWindowsDrivePath in rdd's container_create_request_reconciler.go makes the
 * same check.
 */
function isWindowsDrivePath(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path);
}

/**
 * Check a mount's host folder with the rules of rdd's guestMounts, except the
 * rule that the folder must be in the home folder, because rdd checks that
 * against its own home directory.  On Windows, the drive's colon is allowed,
 * because rdd looks for `:` only after it translates `C:\x` to `/mnt/c/x`.
 */
export function validateMountSource(source: string, platform: NodeJS.Platform): ContainerCreateDialogError | undefined {
  if (!source) {
    return 'required';
  }
  if (platform === 'win32') {
    if (!isWindowsDrivePath(source)) {
      return 'windowsSource';
    }
  } else if (!source.startsWith('/')) {
    return 'absoluteSource';
  }
  if (source.includes(',')) {
    return 'mountComma';
  }
  if ((platform === 'win32' ? source.slice(2) : source).includes(':')) {
    return 'mountColon';
  }
}

/** Check a mount's path in the container, as rdd's guestMounts does. */
export function validateMountTarget(target: string): ContainerCreateDialogError | undefined {
  if (!target) {
    return 'required';
  }
  if (!target.startsWith('/')) {
    return 'absoluteTarget';
  }
  if (target.includes(',')) {
    return 'mountComma';
  }
  if (target.includes(':')) {
    return 'mountColon';
  }
}

/**
 * Split a command line into words.  Whitespace separates words; single quotes
 * keep their text as it is; inside double quotes, a backslash escapes only `"`
 * and `\`; a backslash outside quotes keeps the next character as it is.
 * `''` and `""` are empty words.
 */
export function splitCommandLine(text: string): { words: string[], error?: ContainerCreateDialogError } {
  const words: string[] = [];
  let word = '';
  let inWord = false;
  let i = 0;

  while (i < text.length) {
    const c = text[i++];

    if (/\s/.test(c)) {
      if (inWord) {
        words.push(word);
        word = '';
        inWord = false;
      }
    } else if (c === "'") {
      const end = text.indexOf("'", i);

      if (end < 0) {
        return { words: [], error: 'unterminatedQuote' };
      }
      word += text.slice(i, end);
      i = end + 1;
      inWord = true;
    } else if (c === '"') {
      for (;;) {
        if (i >= text.length) {
          return { words: [], error: 'unterminatedQuote' };
        }
        const d = text[i++];

        if (d === '"') {
          break;
        }
        if (d === '\\' && (text[i] === '"' || text[i] === '\\')) {
          word += text[i++];
        } else {
          word += d;
        }
      }
      inWord = true;
    } else if (c === '\\' && i < text.length) {
      word += text[i++];
      inWord = true;
    } else {
      word += c;
      inWord = true;
    }
  }
  if (inWord) {
    words.push(word);
  }

  return { words };
}

/** The fields of each kind of row that the user types into. */
const textFields = {
  ports:  ['hostPort', 'containerPort'],
  env:    ['name', 'value'],
  mounts: ['source', 'target'],
} as const;

/**
 * Whether every text field of a row is empty; such a row is ignored, so that
 * a stray "Add" click doesn't block Create.
 */
function isEmptyRow(list: keyof typeof textFields, row: object): boolean {
  return textFields[list].every(field => (row as Record<string, unknown>)[field] === '');
}

/** Check every field of the form; `platform` decides the mount source rule. */
export function validateContainerCreateForm(
  form: ContainerCreateForm, existing: string[], platform: NodeJS.Platform,
): ContainerCreateFormErrors {
  const hostPorts = new Set<string>();
  const envNames = new Set<string>();

  return {
    image:   form.image.trim() ? undefined : 'required',
    name:    validateContainerName(form.name, existing),
    command: splitCommandLine(form.command).error,
    ports:   form.ports.map((row) => {
      if (isEmptyRow('ports', row)) {
        return {};
      }
      const errors: RowErrors<PortRow> = {
        hostPort:      validatePort(row.hostPort),
        containerPort: validatePort(row.containerPort),
      };

      if (!errors.hostPort) {
        const key = `${ Number(row.hostPort) }/${ row.protocol }`;

        if (hostPorts.has(key)) {
          errors.hostPort = 'duplicateHostPort';
        }
        hostPorts.add(key);
      }

      return errors;
    }),
    env: form.env.map((row) => {
      if (isEmptyRow('env', row)) {
        return {};
      }
      const errors: RowErrors<EnvRow> = { name: validateEnvName(row.name) };

      if (!errors.name) {
        if (envNames.has(row.name)) {
          errors.name = 'duplicateEnvName';
        }
        envNames.add(row.name);
      }

      return errors;
    }),
    mounts: form.mounts.map((row) => {
      if (isEmptyRow('mounts', row)) {
        return {};
      }

      return {
        source: validateMountSource(row.source, platform),
        target: validateMountTarget(row.target),
      };
    }),
  };
}

/** Whether a form's errors are all empty. */
export function isFormValid(errors: ContainerCreateFormErrors): boolean {
  const { ports, env, mounts, ...fields } = errors;

  return [fields, ...ports, ...env, ...mounts].every(entry => Object.values(entry).every(error => !error));
}

/**
 * Build the ContainerCreateRequest spec from a form that
 * validateContainerCreateForm accepts.  The spec never sets `path`, so the
 * image's entrypoint runs with the command as its arguments, as in
 * `docker run IMAGE COMMAND`.
 */
export function containerCreateSpec(form: ContainerCreateForm, namespace?: string): ContainerCreateRequestSpec {
  const spec: ContainerCreateRequestSpec = {
    image: form.image.trim(),
    state: form.start ? RDDClient.IoRancherdesktopContainersV1alpha1ContainerCreateRequestSpecStateEnum.Running : RDDClient.IoRancherdesktopContainersV1alpha1ContainerCreateRequestSpecStateEnum.Created,
  };

  if (form.name) {
    spec.name = form.name;
  }
  if (namespace) {
    spec.namespace = namespace;
  }

  const { words } = splitCommandLine(form.command);

  if (words.length > 0) {
    spec.args = words;
  }

  const ports = new Map<string, { hostIP: string, hostPort: string }[]>();

  for (const row of form.ports.filter(row => !isEmptyRow('ports', row))) {
    const name = `${ Number(row.containerPort) }/${ row.protocol }`;
    const bindings = ports.get(name) ?? [];

    bindings.push({ hostIP: '', hostPort: String(Number(row.hostPort)) });
    ports.set(name, bindings);
  }
  if (ports.size > 0) {
    spec.ports = [...ports].map(([name, bindings]) => ({ name, bindings }));
  }

  const env = form.env.filter(row => !isEmptyRow('env', row));

  if (env.length > 0) {
    spec.env = Object.fromEntries(env.map(row => [row.name, row.value]));
  }

  const mounts = form.mounts.filter(row => !isEmptyRow('mounts', row));

  if (mounts.length > 0) {
    spec.mounts = mounts.map(({ source, target, readOnly }) => ({ source, target, readOnly }));
  }
  if (form.restartPolicy !== RDDClient.IoRancherdesktopContainersV1alpha1ContainerCreateRequestSpecRestartPolicyEnum.No) {
    spec.restartPolicy = form.restartPolicy as RDDClient.IoRancherdesktopContainersV1alpha1ContainerCreateRequestSpecRestartPolicyEnum;
  }

  return spec;
}
