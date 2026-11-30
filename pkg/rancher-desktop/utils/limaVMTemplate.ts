export interface LimaVMTemplateOptions {
  /** The name of a template in Lima's template library, such as `fedora`. */
  template: string;
  cpus?:    number;
  /** Memory size in GiB. */
  memory?:  number;
  /** Disk size in GiB. */
  disk?:    number;
}

/**
 * Build the Lima template YAML for a new VM: the library template as its
 * base, plus any sizes given.  Sizes are optional because Lima cannot set
 * them on WSL2.
 */
export function limaVMTemplate({ template, cpus, memory, disk }: LimaVMTemplateOptions): string {
  const lines = [`base: template:${ template }`];

  if (cpus !== undefined) {
    lines.push(`cpus: ${ cpus }`);
  }
  if (memory !== undefined) {
    lines.push(`memory: ${ memory }GiB`);
  }
  if (disk !== undefined) {
    lines.push(`disk: ${ disk }GiB`);
  }

  return lines.map(line => `${ line }\n`).join('');
}
