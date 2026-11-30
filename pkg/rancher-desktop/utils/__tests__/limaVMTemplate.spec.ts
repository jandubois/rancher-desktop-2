import { limaVMTemplate } from '../limaVMTemplate';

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
});
