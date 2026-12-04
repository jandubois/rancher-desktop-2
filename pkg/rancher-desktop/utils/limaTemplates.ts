import type { V1ConfigMap } from '@rdd-client';

/** The namespace where rdd stores Lima's template library. */
export const LIMA_TEMPLATE_LIBRARY_NAMESPACE = 'lima-templates';

/** The label that marks a ConfigMap as a template library entry. */
export const LIMA_TEMPLATE_LIBRARY_LABEL = 'lima.rancherdesktop.io/template-library';

/** The annotation that holds a library entry's path, such as `_images/ubuntu-24.04.yaml`. */
export const LIMA_TEMPLATE_PATH_ANNOTATION = 'lima.rancherdesktop.io/template-path';

/** Matches names pinned to a release, such as `fedora-43`, `ubuntu-24.04` or `centos-stream-9`. */
const VERSIONED_NAME = /-\d+(\.\d+)*$/;

/**
 * List the names of the top-level templates in the library; entries in
 * subdirectories such as `_images/` are building blocks, not templates.
 * Unless `showAll` is set, names pinned to a release are left out.
 */
export function limaTemplateNames(configMaps: V1ConfigMap[], showAll: boolean): string[] {
  return configMaps
    .map(cm => cm.metadata?.annotations?.[LIMA_TEMPLATE_PATH_ANNOTATION])
    .filter((path): path is string => !!path && !path.includes('/') && path.endsWith('.yaml'))
    .map(path => path.replace(/\.yaml$/, ''))
    .filter(name => showAll || !VERSIONED_NAME.test(name))
    .sort();
}
