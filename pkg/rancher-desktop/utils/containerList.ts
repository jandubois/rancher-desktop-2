// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: SUSE LLC
// SPDX-FileCopyrightText: The Rancher Desktop Authors

/**
 * How the container pages choose which containers to list and how to group them.
 */

import { IoRancherdesktopContainersV1alpha1Container as Container } from '@rdd-client';

/**
 * The project group of containers outside any compose project or Kubernetes
 * pod. It doubles as the grouping and sort key, so it stays untranslated;
 * containerGroupLabel() shows a translated label in its place.
 */
export const STANDALONE_CONTAINERS_GROUP = 'Standalone Containers';

/**
 * Whether the container pages list a container. Without namespace support,
 * they hide the containers of Kubernetes' own kube-system pods.
 */
export function isListedContainer(container: Container, supportsNamespaces: boolean): boolean {
  return supportsNamespaces || container.status?.labels?.['io.kubernetes.pod.namespace'] !== 'kube-system';
}

/**
 * @returns The container's Kubernetes pod as `namespace/pod`, its compose
 * project, or STANDALONE_CONTAINERS_GROUP.
 */
export function containerProjectGroup(container: Container): string {
  const labels = container.status?.labels ?? {};
  const k8sPodName = labels['io.kubernetes.pod.name'];
  const k8sNamespace = labels['io.kubernetes.pod.namespace'];
  const composeProject = labels['com.docker.compose.project'];

  if (k8sPodName && k8sNamespace) {
    return `${ k8sNamespace }/${ k8sPodName }`;
  } else if (composeProject) {
    return composeProject;
  }
  return STANDALONE_CONTAINERS_GROUP;
}

/**
 * @param group The group key (a container's project group).
 * @returns The text shown for the group.
 */
export function containerGroupLabel(group: string, t: (key: string) => string): string {
  // Compose project and pod names are user data; only the standalone group
  // has a fixed English key that needs a translated label.
  return group === STANDALONE_CONTAINERS_GROUP ? t('containers.manage.table.group.standalone') : group;
}
