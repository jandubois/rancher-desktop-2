import { limaVMSizes } from '../limaVMSizes';

const created = { type: 'Created', status: 'True' };
const runningCondition = { type: 'Running', status: 'True' };

function vm(running: boolean, conditions: object[], status: { cpus?: number, memory?: string } = {}) {
  return { spec: { running }, status: { ...status, conditions } } as any;
}

describe('limaVMSizes', () => {
  it('adds up running and stopped VMs separately', () => {
    const sizes = limaVMSizes([
      vm(true, [created, runningCondition], { cpus: 2, memory: '4Gi' }), // Running
      vm(false, [created, runningCondition], { cpus: 1, memory: '512Mi' }), // Stopping
      vm(true, [created], { cpus: 4, memory: '2Gi' }), // Starting
      vm(false, [created], { cpus: 3, memory: '8Gi' }), // Stopped
      vm(false, [], { cpus: 1, memory: '1Gi' }), // Pending
    ]);

    expect(sizes).toEqual({ running: { cpus: 7, memoryInGB: 6.5 }, stopped: { cpus: 4, memoryInGB: 9 } });
  });

  it('counts a VM as running while its instance may still run', () => {
    const sizes = limaVMSizes([
      vm(true, [created, { type: 'Running', status: 'Unknown', reason: 'Reconciling' }], { cpus: 2, memory: '4Gi' }),
      vm(false, [created, { type: 'Running', status: 'False', reason: 'StopFailed' }], { cpus: 1, memory: '1Gi' }),
      vm(true, [created, { type: 'Running', status: 'False', reason: 'StartFailed' }], { cpus: 3, memory: '2Gi' }),
    ]);

    expect(sizes).toEqual({ running: { cpus: 3, memoryInGB: 5 }, stopped: { cpus: 3, memoryInGB: 2 } });
  });

  it('counts unset and malformed sizes as zero', () => {
    const sizes = limaVMSizes([
      vm(true, [created, runningCondition]),
      vm(true, [created, runningCondition], { cpus: 2, memory: 'lots' }),
    ]);

    expect(sizes).toEqual({ running: { cpus: 2, memoryInGB: 0 }, stopped: { cpus: 0, memoryInGB: 0 } });
  });
});
