import { Document, isCollection, isMap, isScalar, parseDocument, type Node } from 'yaml';

export interface LimaVMTemplateOptions {
  /** The name of a template in Lima's template library, such as `fedora`. */
  template: string;
  cpus?:    number;
  /** Memory size in GiB. */
  memory?:  number;
  /** Disk size in GiB. */
  disk?:    number;
}

/** The overlay keys that the Create VM dialog's form sets. */
export type LimaVMTemplateKey = 'base' | 'cpus' | 'memory' | 'disk';

/**
 * Why the form can't show an overlay.  `'syntax'` means the overlay does not
 * parse, or its root is not a mapping.  Otherwise one of the form's keys has
 * a value that the form can't take, and `value` is that value's YAML text.
 */
export type LimaVMTemplateReason = 'syntax' | { key: LimaVMTemplateKey, value: string };

/** The result of limaVMTemplateValues: the form's values, or why the form can't show the overlay. */
export type LimaVMTemplateRead = { values: Partial<LimaVMTemplateOptions> } | { reason: LimaVMTemplateReason };

/** The templates and size ranges that the form offers.  limaVMTemplateValues checks each value against them. */
export interface LimaVMTemplateLimits {
  templates:     { all: string[] };
  hostCpus:      number;
  hostMemoryGiB: number;
  /** False where Lima cannot set a VM's sizes (WSL2); the size keys are then ignored. */
  supportsSizes: boolean;
}

const gibibyte = 2 ** 30;

/** Binary multipliers for Lima's size suffixes. */
const sizeUnits: Record<string, number> = {
  '': 1, k: 2 ** 10, m: 2 ** 20, g: 2 ** 30, t: 2 ** 40, p: 2 ** 50,
};

/**
 * Parse a Lima memory or disk size into bytes, as go-units RAMInBytes does
 * for its usual forms.  A size is a non-negative decimal number, an optional
 * space, and an optional suffix in any case.  The suffix is `b`, or one of
 * `k`, `m`, `g`, `t` and `p` with an optional `b` or `ib` after it.  Every
 * multiplier is binary, so `4G` and `4GiB` are both 4 GiB.  RAMInBytes also
 * accepts rarer forms, such as `.5G` and `+4G`, which this rejects, so the
 * dialog's form can't show them.  A YAML number is a size in bytes.  This is
 * not a Kubernetes quantity, where `G` means 10^9.
 */
export function parseLimaSize(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return value >= 0 ? value : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const match = /^(\d+(?:\.\d+)?) ?(?:([kmgtp])(?:i?b)?|b)?$/i.exec(value);

  if (!match) {
    return undefined;
  }

  return Number(match[1]) * sizeUnits[(match[2] ?? '').toLowerCase()];
}

/** The library template in a `base` value such as `template:fedora`, or undefined for any other value. */
function baseTemplate(value: unknown): string | undefined {
  return typeof value === 'string' ? /^template:(?:\/\/)?(.+)$/.exec(value)?.[1] : undefined;
}

/** A size in GiB, or undefined when it is not a whole number of GiB. */
function sizeInGiB(value: unknown): number | undefined {
  const bytes = parseLimaSize(value);

  return bytes !== undefined && Number.isInteger(bytes / gibibyte) ? bytes / gibibyte : undefined;
}

/** Whether a scalar overlay value already has the form's value for `key`, in any notation. */
function sameValue(key: LimaVMTemplateKey, current: unknown, wanted: string | number): boolean {
  switch (key) {
  case 'base':
    return baseTemplate(current) === wanted;
  case 'cpus':
    return current === wanted;
  default:
    return sizeInGiB(current) === wanted;
  }
}

/**
 * Build the Lima template YAML for a new VM: the library template as its
 * base, plus any sizes given.  Sizes are optional because Lima cannot set
 * them on WSL2.  Given `overlay`, the user's edited text, it writes the
 * values into that text and leaves the rest of it as it was, byte for byte.
 * It replaces only the text of a value that changed, and appends a missing
 * key on a new line at the end.  A key that already holds the value keeps
 * its notation.  It rewrites the whole overlay instead when it has to
 * replace a block scalar or a collection, fill in an explicit key without a
 * value, fill in an empty value that has a tag, or add a key to a flow
 * mapping, an indented mapping or a document that ends with a `...` marker.
 * The rewrite keeps the comments, key order and other keys, but normalizes
 * their notation.
 */
export function limaVMTemplate({ template, cpus, memory, disk }: LimaVMTemplateOptions, overlay = ''): string {
  const doc = parseDocument(overlay);
  const values: [LimaVMTemplateKey, string | number | undefined, string | number | undefined][] = [
    ['base', template, `template:${ template }`],
    ['cpus', cpus, cpus],
    ['memory', memory, `${ memory }GiB`],
    ['disk', disk, `${ disk }GiB`],
  ];
  const changes: { key: LimaVMTemplateKey, missing: boolean, node: unknown, text: string | number }[] = [];

  for (const [key, wanted, text] of values) {
    if (wanted === undefined || text === undefined) {
      continue;
    }
    // For an explicit key with no value, as in `? cpus`, doc.get returns
    // undefined as it does for a missing key, so only doc.has tells them apart.
    const missing = !doc.has(key);
    const node = doc.get(key, true);

    if (!isScalar(node) || !sameValue(key, node.value, wanted)) {
      changes.push({ key, missing, node, text });
    }
  }

  if (changes.length === 0) {
    return overlay;
  }
  const root = doc.contents;
  // A key appended at column 0 joins the root map only when that map starts
  // at column 0 too.  A map that starts right after a leading byte-order mark
  // is at column 0.  After a `...` marker, the key would start a second
  // document.
  const rootStart = root?.range?.[0] ?? 0;
  const rootAtColumn0 = rootStart === 0 || overlay[rootStart - 1] === '\n' || (rootStart === 1 && overlay.startsWith('\uFEFF'));
  const canAppend = (root === null || (isMap(root) && !root.flow && rootAtColumn0)) && !doc.directives.docEnd;
  // A tag on an empty value, as in `cpus: !!null`, would apply to the text
  // spliced in after it.  The parsed value depends on the tag (null, '' or
  // an empty Buffer), but its range is always empty, so the check tests the
  // range.
  const emptyTagged = (node: unknown) => isScalar(node) && !!node.tag && !!node.range && node.range[0] === node.range[1];
  const canSplice = changes.every(({ missing, node }) => missing
    ? canAppend
    : isScalar(node) && !!node.range && node.type !== 'BLOCK_LITERAL' && node.type !== 'BLOCK_FOLDED' && !emptyTagged(node));

  if (!canSplice) {
    for (const { key, node, text } of changes) {
      if (isScalar(node)) {
        if (emptyTagged(node)) {
          // The tag would otherwise apply to the form's value.
          node.tag = undefined;
        }
        // Set the scalar's value rather than replacing the node, to keep its comments.
        node.value = text;
      } else {
        doc.set(key, text);
      }
    }

    return doc.toString();
  }

  // Splice from the end of the text backwards, so that each edit leaves the
  // ranges of the ones before it in place.
  const splices = changes
    .flatMap(({ node, text }) => (isScalar(node) && node.range ? [{ range: node.range, text: `${ text }` }] : []))
    .sort((a, b) => b.range[0] - a.range[0]);
  let result = overlay;

  for (const { range: [start, end], text } of splices) {
    // A key with no value, as in `cpus:` or `cpus: &a # c`, has an empty
    // range, which can touch the colon, an anchor or a comment.
    const empty = start === end;
    const before = empty && !/\s/.test(result[start - 1] ?? '') ? ' ' : '';
    const after = empty && end < result.length && !/[\r\n]/.test(result[end]) ? ' ' : '';

    result = `${ result.slice(0, start) }${ before }${ text }${ after }${ result.slice(end) }`;
  }
  for (const { key, missing, text } of changes) {
    if (missing) {
      result += `${ result === '' || result.endsWith('\n') ? '' : '\n' }${ key }: ${ text }\n`;
    }
  }

  return result;
}

/** The first line of the overlay's first YAML error, or undefined when it parses. */
export function limaVMTemplateSyntaxError(overlay: string): string | undefined {
  return parseDocument(overlay).errors[0]?.message.split('\n')[0];
}

/**
 * A value's YAML text on one line, cut at 40 characters.  A value that is
 * only a tag, such as `cpus: !!int`, shows the tag.
 */
function valueText(node: Node, doc: Document, source: string): string {
  let text: string;

  if (isCollection(node)) {
    const flow = node.clone();

    flow.flow = true;
    text = new Document(flow).toString({ lineWidth: 0 });
  } else {
    text = node.range ? source.slice(node.range[0], node.range[1]) : String(node);
  }
  if (!text && node.tag) {
    text = doc.directives?.tagString(node.tag) ?? node.tag;
  }
  text = text.replace(/\s*\n\s*/g, ' ').trim();

  return text.length > 40 ? `${ text.slice(0, 39) }…` : text;
}

/**
 * Read the form's values back out of an overlay.  A key missing from the
 * overlay is missing from `values` too, so the form keeps its own value for
 * that key.  When the form can't show the overlay, this returns the reason
 * instead.
 */
export function limaVMTemplateValues(overlay: string, limits: LimaVMTemplateLimits): LimaVMTemplateRead {
  const doc = parseDocument(overlay);

  if (doc.errors.length > 0 || (doc.contents !== null && !isMap(doc.contents))) {
    return { reason: 'syntax' };
  }
  const values: Partial<LimaVMTemplateOptions> = {};
  const inRange = (value: number, max: number) => value >= Math.min(2, max) && value <= max;
  const readers: [LimaVMTemplateKey, (value: unknown) => boolean][] = [
    ['base', (value) => {
      const template = baseTemplate(value);

      if (template === undefined || !limits.templates.all.includes(template)) {
        return false;
      }
      values.template = template;

      return true;
    }],
  ];

  if (limits.supportsSizes) {
    readers.push(
      ['cpus', (value) => {
        if (typeof value !== 'number' || !Number.isInteger(value) || !inRange(value, limits.hostCpus)) {
          return false;
        }
        values.cpus = value;

        return true;
      }],
      ['memory', (value) => {
        const memory = sizeInGiB(value);

        if (memory === undefined || !inRange(memory, limits.hostMemoryGiB)) {
          return false;
        }
        values.memory = memory;

        return true;
      }],
      ['disk', (value) => {
        const disk = sizeInGiB(value);

        if (disk === undefined || disk < 1) {
          return false;
        }
        values.disk = disk;

        return true;
      }],
    );
  }

  for (const [key, read] of readers) {
    const node = doc.get(key, true) as Node | undefined;

    // A key with no value, such as `cpus:` or `cpus: ~`, counts as missing.
    if (node === undefined || (isScalar(node) && node.value === null)) {
      continue;
    }
    if (!isScalar(node) || !read(node.value)) {
      return { reason: { key, value: valueText(node, doc, overlay) } };
    }
  }

  return { values };
}
