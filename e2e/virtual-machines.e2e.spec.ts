import os from 'os';

import { ElectronApplication, Page, expect, test } from '@playwright/test';

import { NavPage } from './pages/nav-page';
import { VirtualMachinesPage } from './pages/virtual-machines-page';
import {
  answerMessageBox, CONFIRM_DELETE, getRDDConfig, lastMessageBox, rdd, startSlowerDesktop, teardown,
} from './utils/TestUtils';

import * as RDDClient from '@rdd-client';

let page: Page;

test.describe.configure({ mode: 'serial' });

test.describe('Virtual Machines Tests', () => {
  let electronApp: ElectronApplication;
  let client: RDDClient.LimaRancherdesktopIoV1alpha1Api;
  let coreClient: RDDClient.CoreV1Api;
  let rddConfigCleanup = () => {};

  const namespace = 'e2e-vm';
  const vmName = 'test-vm';
  const templateName = 'e2e-vm-source';
  const createdVMName = 'created-vm';
  const newNamespace = 'e2e-vm-new';
  const existingNamespaceVMName = 'existing-ns-vm';
  const mainWindowEnabled = async() => await (await electronApp.browserWindow(page)).evaluate(window => window.isEnabled());
  const limaVMNames = async() => (await client.listLimaVMForAllNamespaces()).items.map(vm => vm.metadata?.name);

  test.beforeAll(async({ colorScheme }, testInfo) => {
    [electronApp, page] = await startSlowerDesktop(testInfo);
    const [rddConfig, cleanup] = await getRDDConfig();

    rddConfigCleanup = cleanup;
    client = rddConfig.makeApiClient(RDDClient.LimaRancherdesktopIoV1alpha1Api);
    coreClient = rddConfig.makeApiClient(RDDClient.CoreV1Api);

    const navPage = new NavPage(page);

    await navPage.waitForAppSettled();
  });

  test.afterAll(async({ colorScheme }, testInfo) => {
    await teardown(electronApp, testInfo);
    rddConfigCleanup();
  });

  test('should navigate to virtual machines page', async() => {
    const navPage = new NavPage(page);
    const virtualMachinesPage = await navPage.navigateTo('VirtualMachines');

    await expect(navPage.mainTitle).toHaveText('Virtual Machines');
    await expect(virtualMachinesPage.table).toContainText('There are no virtual machines to show');
  });

  test('should display a new virtual machine', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);

    await rdd('ctl', 'create', 'namespace', namespace);
    await rdd('ctl', 'create', 'configmap', templateName, `--namespace=${ namespace }`, '--from-literal=template=images: []');
    await client.createNamespacedLimaVM({
      namespace,
      body: {
        apiVersion: 'lima.rancherdesktop.io/v1alpha1',
        kind:       'LimaVM',
        metadata:   { name: vmName },
        spec:       {
          templateRef: { name: templateName, namespace },
          running:     false,
        },
      },
    });

    const row = virtualMachinesPage.getVirtualMachineRow(vmName);

    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(virtualMachinesPage.getNamespaceGroup(namespace)).toBeVisible();
    await expect(virtualMachinesPage.getVirtualMachineStatus(vmName)).toHaveText('Pending');
  });

  test('should start and stop a virtual machine', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    // The mock control plane doesn't run a LimaVM controller, so only the desired state changes.
    const desiredRunning = async() => (await client.readNamespacedLimaVM({ namespace, name: vmName })).spec?.running;

    await virtualMachinesPage.clickVirtualMachineAction(vmName, 'Start');
    await expect.poll(desiredRunning).toBe(true);
    await virtualMachinesPage.clickVirtualMachineAction(vmName, 'Stop');
    await expect.poll(desiredRunning).toBe(false);
  });

  test('should delete a virtual machine', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);

    await answerMessageBox(electronApp, CONFIRM_DELETE);
    await virtualMachinesPage.clickVirtualMachineAction(vmName, 'Delete');
    await expect(lastMessageBox(electronApp)).resolves.toMatchObject({ message: 'Delete 1 virtual machine?', detail: `${ namespace }/${ vmName }` });
    await expect(virtualMachinesPage.getVirtualMachineRow(vmName)).toHaveCount(0, { timeout: 15_000 });
    await expect(client.readNamespacedLimaVM({ namespace, name: vmName })).rejects.toMatchObject({ code: 404 });
  });

  test('should list the template library in the Create dialog', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    const libraryNamespace = 'lima-templates';

    // The mock control plane runs no controller that fills the library.
    await coreClient.readNamespace({ name: libraryNamespace }).catch(async() => {
      await coreClient.createNamespace({ body: { metadata: { name: libraryNamespace } } });
    });
    for (const name of ['fedora', 'ubuntu', 'ubuntu-24.04']) {
      await coreClient.createNamespacedConfigMap({
        namespace: libraryNamespace,
        body:      {
          metadata: {
            name,
            labels:      { 'lima.rancherdesktop.io/template-library': 'true' },
            annotations: { 'lima.rancherdesktop.io/template-path': `${ name }.yaml` },
          },
          data: { template: 'images: []' },
        },
      });
    }

    await expect(virtualMachinesPage.createButton).toBeEnabled({ timeout: 15_000 });
    const dialog = await virtualMachinesPage.openCreateDialog(electronApp);

    await expect(dialog.templateOptions).toHaveText(['fedora', 'ubuntu']);
    await dialog.showAll.click();
    await expect(dialog.templateOptions).toHaveText(['fedora', 'ubuntu', 'ubuntu-24.04']);
    await Promise.all([dialog.page.waitForEvent('close'), dialog.cancelButton.click()]);
  });

  test('should create a virtual machine from the Create dialog', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    const dialog = await virtualMachinesPage.openCreateDialog(electronApp);

    // On macOS, a disabled main window blocks clicks on its child windows, the dialog included.
    expect(await mainWindowEnabled()).toBe(true);
    await dialog.fillNewNamespace(newNamespace);
    await dialog.name.fill(createdVMName);
    await expect(dialog.template).toHaveValue('fedora');
    await Promise.all([dialog.page.waitForEvent('close'), dialog.createButton.click()]);

    await expect.poll(async() => (await client.readNamespacedLimaVM({ namespace: newNamespace, name: createdVMName }).catch(() => undefined))?.spec)
      .toMatchObject({ templateRef: { name: createdVMName }, running: true });
    await expect(coreClient.readNamespace({ name: newNamespace })).resolves.toMatchObject({ metadata: { name: newNamespace } });
    const { data } = await coreClient.readNamespacedConfigMap({ namespace: newNamespace, name: createdVMName });
    // Lima's WSL2 driver cannot set sizes, so the dialog sends none on Windows.
    const sizes = os.platform() === 'win32' ? '' : 'cpus: \\d+\\nmemory: \\d+GiB\\ndisk: 100GiB\\n';

    expect(data?.template).toMatch(new RegExp(`^base: template:fedora\\n${ sizes }$`));
    await expect(virtualMachinesPage.getVirtualMachineRow(createdVMName)).toBeVisible({ timeout: 15_000 });
  });

  test('should create a virtual machine in an existing namespace', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    const dialog = await virtualMachinesPage.openCreateDialog(electronApp);

    // The system namespaces are hidden; the namespaces this suite made are listed.
    await expect(dialog.namespaceOptions).not.toContainText(['lima-templates']);
    await expect(dialog.namespaceOptions).toContainText([namespace, newNamespace, 'New namespace...']);
    await dialog.namespace.selectOption(namespace);
    await expect(dialog.newNamespace).toHaveCount(0);
    await dialog.name.fill(existingNamespaceVMName);
    await Promise.all([dialog.page.waitForEvent('close'), dialog.createButton.click()]);

    await expect.poll(async() => (await client.readNamespacedLimaVM({ namespace, name: existingNamespaceVMName }).catch(() => undefined))?.spec)
      .toMatchObject({ templateRef: { name: existingNamespaceVMName }, running: true });
    await expect(virtualMachinesPage.getVirtualMachineRow(existingNamespaceVMName)).toBeVisible({ timeout: 15_000 });
  });

  test('should create nothing when the Create dialog is cancelled', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    const before = await limaVMNames();
    const dialog = await virtualMachinesPage.openCreateDialog(electronApp);

    await dialog.name.fill('cancelled-vm');
    await Promise.all([dialog.page.waitForEvent('close'), dialog.cancelButton.click()]);
    expect(await limaVMNames()).toEqual(before);
  });
});
