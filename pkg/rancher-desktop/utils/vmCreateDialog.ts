import { LIMA_TEMPLATE_LIBRARY_NAMESPACE } from '@pkg/utils/limaTemplates';
import type { LimaVMSizes } from '@pkg/utils/limaVMSizes';

/** What the Create VM dialog needs to show its form. */
export interface VMCreateDialogOptions {
  templates:            { curated: string[], all: string[] };
  /** `namespace/name` of every LimaVM. */
  existing:             string[];
  /** The namespaces a new VM may go in, as `userNamespaces` returns them. */
  namespaces:           string[];
  hostCpus:             number;
  hostMemoryGiB:        number;
  /** The sizes of every existing LimaVM. */
  otherVirtualMachines: LimaVMSizes;
  /** False where Lima cannot set a VM's sizes (WSL2). */
  supportsSizes:        boolean;
  defaults?:            VMCreateDialogDefaults;
}

/** The values that seed the Create VM dialog's form fields. */
export interface VMCreateDialogDefaults {
  namespace?: string;
  name?:      string;
  template?:  string;
  cpus?:      number;
  /** Memory size in GiB. */
  memory?:    number;
  /** Disk size in GiB. */
  disk?:      number;
  running?:   boolean;
}

/** The values the Create VM dialog returns; the `rdd/limaVMCreate` argument. */
export interface VMCreateDialogResult {
  namespace:       string;
  /** True when `namespace` is a new namespace that creating the VM creates first. */
  createNamespace: boolean;
  name:            string;
  /** The Lima template overlay to store in the VM's ConfigMap. */
  overlay:         string;
  running:         boolean;
}

/** The translation key of an invalid value's error. */
export type VMCreateDialogError = 'required' | 'dns1123Label' | 'tooLong' | 'duplicate' | 'namespaceExists' | 'diskSize';

const dns1123Label = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const dns1123LabelMaxLength = 63;

/** Check a Kubernetes namespace or object name that must be a DNS-1123 label. */
export function validateDNS1123Label(value: string): VMCreateDialogError | undefined {
  if (!value) {
    return 'required';
  }
  if (value.length > dns1123LabelMaxLength) {
    return 'tooLong';
  }
  if (!dns1123Label.test(value)) {
    return 'dns1123Label';
  }
}

/** The name part of a `namespace/name` entry. */
function entryName(entry: string): string {
  return entry.slice(entry.indexOf('/') + 1);
}

/**
 * Check a new VM's name.  LimaVM names must be unique across all namespaces,
 * as validateLimaVMUniqueName in rdd/pkg/controllers/lima/limavm/validation.go
 * enforces, so a VM of the same name in any namespace is a duplicate.
 */
export function validateVMName(name: string, existing: string[]): VMCreateDialogError | undefined {
  const error = validateDNS1123Label(name);

  if (error) {
    return error;
  }
  if (existing.some(entry => entryName(entry) === name)) {
    return 'duplicate';
  }
}

/**
 * The default name for a new VM from `template`.  validateVMName accepts only
 * DNS-1123 labels, so this lower-cases the template's name, and turns dots and
 * underscores into dashes as Lima does for hostnames.  When a VM in any
 * namespace already has that name, it adds a `-2`, `-3`, ... suffix.  It cuts
 * a long name short so that the name and its suffix fit in 63 characters.
 */
export function defaultVMName(template: string, existing: string[]): string {
  const base = template.toLowerCase().replace(/[._]/g, '-');
  const taken = new Set(existing.map(entryName));
  const withSuffix = (suffix: string) => {
    // A cut can leave a dash at the end of the base, and a label can't end in one.
    const cut = base.slice(0, dns1123LabelMaxLength - suffix.length).replace(/-+$/, '');

    return `${ cut }${ suffix }`;
  };
  let name = withSuffix('');

  for (let n = 2; taken.has(name); n++) {
    name = withSuffix(`-${ n }`);
  }

  return name;
}

/**
 * The sorted names of the namespaces a user would put a VM in, leaving out
 * the cluster's and rdd's own: `kube-*`, `rdd-system` and `lima-templates`.
 */
export function userNamespaces(names: string[]): string[] {
  const system = ['rdd-system', LIMA_TEMPLATE_LIBRARY_NAMESPACE];

  return names.filter(name => !name.startsWith('kube-') && !system.includes(name)).sort();
}

/** Check the name of a namespace to create; `namespaces` lists those that exist. */
export function validateNewNamespace(name: string, namespaces: string[]): VMCreateDialogError | undefined {
  const error = validateDNS1123Label(name);

  if (error) {
    return error;
  }
  if (namespaces.includes(name)) {
    return 'namespaceExists';
  }
}

/** Check a disk size in GiB. */
export function validateDiskSize(disk: number): VMCreateDialogError | undefined {
  if (!Number.isInteger(disk) || disk < 1) {
    return 'diskSize';
  }
}

/** A line of the code frame under a go-yaml error, such as `>  2 | cpus: abc`, `   3 | disk: 100GiB` or the caret line. */
const codeFrameLine = /^\s*(?:(?:>\s*)?\d+ \||\^\s*$)/;

/**
 * The message of a failed template check: the `message` of the API error's
 * JSON body, without the `admission webhook "<name>" denied the request: `
 * prefixes that each webhook in the chain adds.  A go-yaml error from Lima
 * quotes the overlay's lines under its first line.  This drops those
 * lines, because the first line already gives the line and column, and
 * the user can find that line in the YAML editor.
 */
export function templateCheckMessage(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);
  let body = (error as { body?: unknown } | undefined)?.body;

  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      // The body is not JSON; keep the error's own message.
    }
  }
  if (typeof (body as { message?: unknown } | undefined)?.message === 'string') {
    message = (body as { message: string }).message;
  }

  return message
    .replace(/^(?:admission webhook "[^"]*" denied the request: )+/, '')
    .split('\n')
    .filter(line => !codeFrameLine.test(line))
    .join('\n')
    .trim();
}
