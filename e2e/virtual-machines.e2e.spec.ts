import os from 'os';

import { ElectronApplication, Page, expect, test } from '@playwright/test';

import { NavPage } from './pages/nav-page';
import { VirtualMachinesPage } from './pages/virtual-machines-page';
import {
  answerMessageBox, CONFIRM_DELETE, getRDDConfig, isWindowEnabled, lastMessageBox, rdd, startSlowerDesktop, teardown,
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
  const yamlVMName = 'yaml-vm';
  const mainWindowEnabled = () => isWindowEnabled(electronApp, page);
  const limaVMNames = async() => (await client.listLimaVMForAllNamespaces()).items.map(vm => vm.metadata?.name);
  /**
   * Check that the draft ConfigMap of the dialog's template checks is gone.
   * The main window deletes it after the dialog closes, so wait for that.
   */
  const expectNoDraft = async() => {
    await expect.poll(() => coreClient.readNamespacedConfigMap({ namespace: 'default', name: 'vm-create-dialog-draft' })
      .then(() => undefined, (error: { code?: number }) => error.code))
      .toBe(404);
  };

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
    await expectNoDraft();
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
    await expectNoDraft();
  });

  test('should create a virtual machine from the YAML editor', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    const dialog = await virtualMachinesPage.openCreateDialog(electronApp);

    await dialog.namespace.selectOption(namespace);
    await dialog.name.fill(yamlVMName);
    // Switching to YAML leaves the checkbox where it was, except on Windows,
    // where the dialog doesn't show the size fields and grows instead.  Under
    // Playwright the dialog window isn't sized to its content, so the page
    // scrolls, and clicking YAML scrolls it back to the top.  The test measures
    // the checkbox's distance from the Form | YAML control at the top of the
    // dialog, because that distance doesn't change when the page scrolls.
    const runningOffset = async() => ((await dialog.running.boundingBox())?.y ?? NaN) - ((await dialog.modeYAML.boundingBox())?.y ?? NaN);
    const before = await runningOffset();

    await dialog.modeYAML.click();
    await expect(dialog.yaml).toContainText('base: template:fedora');
    if (os.platform() !== 'win32') {
      expect(await runningOffset()).toBeCloseTo(before, 1);
    }
    // The YAML ends in a newline, so text typed at the end goes on a line of its own.
    await dialog.yaml.click();
    await dialog.page.keyboard.press('ControlOrMeta+End');
    await dialog.page.keyboard.type('mounts: []');
    // Create waits for the template check of the edited YAML.
    await expect(dialog.createButton).toBeEnabled({ timeout: 15_000 });
    await Promise.all([dialog.page.waitForEvent('close'), dialog.createButton.click()]);

    await expect.poll(async() => (await client.readNamespacedLimaVM({ namespace, name: yamlVMName }).catch(() => undefined))?.spec)
      .toMatchObject({ templateRef: { name: yamlVMName }, running: true });
    const { data } = await coreClient.readNamespacedConfigMap({ namespace, name: yamlVMName });

    expect(data?.template).toMatch(/^base: template:fedora\n(?:.*\n)*mounts: \[\]$/);
    await expectNoDraft();
  });

  test('should create nothing when the Create dialog is cancelled', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    const before = await limaVMNames();
    const dialog = await virtualMachinesPage.openCreateDialog(electronApp);

    await dialog.name.fill('cancelled-vm');
    await Promise.all([dialog.page.waitForEvent('close'), dialog.cancelButton.click()]);
    expect(await limaVMNames()).toEqual(before);
    await expectNoDraft();
  });

  test('should delete the draft when Escape closes the Create dialog', async() => {
    const virtualMachinesPage = new VirtualMachinesPage(page);
    const before = await limaVMNames();
    const dialog = await virtualMachinesPage.openCreateDialog(electronApp);

    await dialog.modeYAML.click();
    await expect(dialog.yaml).toContainText('base: template:fedora');
    await dialog.yaml.click();
    await dialog.page.keyboard.press('ControlOrMeta+End');
    await dialog.page.keyboard.type('mounts: []');
    // Create is enabled once the check of the edited YAML has written the draft.
    await expect(dialog.createButton).toBeEnabled({ timeout: 15_000 });
    // The app's shortcuts listen for before-input-event in the main process.  A key press
    // sent over CDP doesn't fire that event, so the test sends Escape from the main process.
    await Promise.all([dialog.page.waitForEvent('close'), electronApp.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows();
      const dialogWindow = windows.find(window => window.webContents.getURL().includes('VMCreateDialog'));

      if (!dialogWindow) {
        throw new Error(`no Create VM dialog among ${ windows.map(window => window.webContents.getURL()).join(', ') }`);
      }
      dialogWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    })]);
    expect(await limaVMNames()).toEqual(before);
    await expectNoDraft();
  });
});
