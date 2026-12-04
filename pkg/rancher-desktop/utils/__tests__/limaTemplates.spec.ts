import { LIMA_TEMPLATE_PATH_ANNOTATION, limaTemplateNames } from '../limaTemplates';

function entry(path?: string) {
  return { metadata: { annotations: path ? { [LIMA_TEMPLATE_PATH_ANNOTATION]: path } : {} } } as any;
}

const library = [
  'ubuntu.yaml', 'ubuntu-24.04.yaml', 'ubuntu-lts.yaml', 'fedora.yaml', 'fedora-43.yaml',
  'alpine-3.21.yaml', 'alpine-iso.yaml', 'centos-stream-9.yaml', 'opensuse-leap-15.yaml',
  'macos-26.yaml', 'windows-2025.yaml', 'k3s.yaml', 'k0s.yaml', 'k8s.yaml', 'default.yaml',
  '_images/ubuntu-24.04.yaml', '_default/mounts.yaml', 'experimental/gentoo.yaml',
].map(path => entry(path));

describe('limaTemplateNames', () => {
  it('lists only unversioned top-level templates by default', () => {
    expect(limaTemplateNames(library, false)).toEqual([
      'alpine-iso', 'default', 'fedora', 'k0s', 'k3s', 'k8s', 'ubuntu', 'ubuntu-lts',
    ]);
  });

  it('adds versioned top-level templates when showing all', () => {
    expect(limaTemplateNames(library, true)).toEqual([
      'alpine-3.21', 'alpine-iso', 'centos-stream-9', 'default', 'fedora', 'fedora-43', 'k0s', 'k3s', 'k8s',
      'macos-26', 'opensuse-leap-15', 'ubuntu', 'ubuntu-24.04', 'ubuntu-lts', 'windows-2025',
    ]);
  });

  it('skips entries without a path annotation', () => {
    expect(limaTemplateNames([entry(), entry('ubuntu.yaml')], false)).toEqual(['ubuntu']);
  });
});
