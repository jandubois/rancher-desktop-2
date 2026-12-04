import { limaVMStatus } from '@pkg/utils/limaVMStatus';
import parseQuantity from '@pkg/utils/parseQuantity';

import type { IoRancherdesktopLimaV1alpha1LimaVM as LimaVM } from '@rdd-client';

/** The CPUs and memory (GiB) of a set of LimaVMs, split by whether they run. */
export interface LimaVMSizes {
  running: { cpus: number, memoryInGB: number };
  stopped: { cpus: number, memoryInGB: number };
}

/**
 * Whether a LimaVM's instance may hold its CPUs and memory: while it starts,
 * runs or stops, while rdd rechecks a VM that should run (after rdd
 * restarts), and after a stop that failed.
 */
function mayRun(vm: LimaVM): boolean {
  switch (limaVMStatus(vm).state) {
  case 'Running': case 'Starting': case 'Stopping':
    return true;
  case 'Unknown':
    return !!vm.spec?.running;
  case 'Failed':
    return vm.status?.conditions?.find(c => c.type === 'Running')?.reason === 'StopFailed';
  default:
    return false;
  }
}

/**
 * Add up the configured sizes of the given LimaVMs. A VM counts as running
 * while its instance may hold its CPUs and memory (see mayRun), and as
 * stopped otherwise. A size that is unset (WSL2, or before the VM exists) or
 * invalid counts as zero.
 */
export function limaVMSizes(vms: LimaVM[]): LimaVMSizes {
  const sizes: LimaVMSizes = { running: { cpus: 0, memoryInGB: 0 }, stopped: { cpus: 0, memoryInGB: 0 } };

  for (const vm of vms) {
    const sum = mayRun(vm) ? sizes.running : sizes.stopped;
    let memoryInBytes = 0;

    try {
      memoryInBytes = parseQuantity(vm.status?.memory);
    } catch {
      // An unparseable quantity counts as zero.
    }
    sum.cpus += vm.status?.cpus ?? 0;
    sum.memoryInGB += memoryInBytes / 2 ** 30;
  }

  return sizes;
}
