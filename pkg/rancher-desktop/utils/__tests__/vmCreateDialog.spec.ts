import {
  defaultVMName, userNamespaces, validateDiskSize, validateDNS1123Label, validateNewNamespace, validateVMName,
} from '../vmCreateDialog';

describe('validateDNS1123Label', () => {
  it.each(['default', 'my-vm', 'vm2', 'a', 'a'.repeat(63)])('accepts %s', (value) => {
    expect(validateDNS1123Label(value)).toBeUndefined();
  });

  it.each([
    ['', 'required'],
    ['MyVM', 'dns1123Label'],
    ['-vm', 'dns1123Label'],
    ['vm-', 'dns1123Label'],
    ['my_vm', 'dns1123Label'],
    ['my.vm', 'dns1123Label'],
    ['a'.repeat(64), 'tooLong'],
  ])('rejects %s', (value, error) => {
    expect(validateDNS1123Label(value)).toEqual(error);
  });
});

describe('validateVMName', () => {
  const existing = ['default/fedora', 'other/ubuntu'];

  it('accepts a new name', () => {
    expect(validateVMName('debian', existing)).toBeUndefined();
  });

  it('rejects an invalid name', () => {
    expect(validateVMName('Debian', existing)).toEqual('dns1123Label');
  });

  it('rejects a name used in another namespace', () => {
    expect(validateVMName('ubuntu', existing)).toEqual('duplicate');
  });

  it('rejects a name used in the same namespace', () => {
    expect(validateVMName('fedora', existing)).toEqual('duplicate');
  });

  it('accepts a name that only a namespace shares', () => {
    expect(validateVMName('other', existing)).toBeUndefined();
  });
});

describe('defaultVMName', () => {
  const long = 'a'.repeat(60);

  it.each([
    ['fedora', [], 'fedora'],
    ['ubuntu-24.04', [], 'ubuntu-24-04'],
    ['My_Dev', [], 'my-dev'],
    ['fedora', ['default/fedora', 'default/fedora-2'], 'fedora-3'],
    ['fedora', ['other/fedora'], 'fedora-2'],
    [`${ long }-bcd`, [], `${ long }-bc`],
    [`${ long }-bcd`, [`default/${ long }-bc`], `${ long }-2`],
  ])('names a VM from template %s with existing VMs %j as %s', (template, existing, name) => {
    expect(defaultVMName(template, existing)).toEqual(name);
  });
});

describe('validateDiskSize', () => {
  it.each([1, 100])('accepts %d', (disk) => {
    expect(validateDiskSize(disk)).toBeUndefined();
  });

  it.each([0, -5, 1.5, NaN])('rejects %d', (disk) => {
    expect(validateDiskSize(disk)).toEqual('diskSize');
  });
});

describe('userNamespaces', () => {
  it('sorts the names and leaves out the system namespaces', () => {
    expect(userNamespaces(['work', 'kube-system', 'rdd-system', 'default', 'lima-templates', 'kube-public', 'rancher-desktop', 'kubernetes']))
      .toEqual(['default', 'kubernetes', 'rancher-desktop', 'work']);
  });
});

describe('validateNewNamespace', () => {
  it('accepts a new name', () => {
    expect(validateNewNamespace('work', ['default'])).toBeUndefined();
  });

  it('rejects an invalid name', () => {
    expect(validateNewNamespace('Work', ['default'])).toEqual('dns1123Label');
  });

  it('rejects a namespace that exists', () => {
    expect(validateNewNamespace('default', ['default'])).toEqual('namespaceExists');
  });
});
