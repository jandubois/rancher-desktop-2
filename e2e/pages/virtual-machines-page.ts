import { expect } from '@playwright/test';

import type { ElectronApplication, Locator, Page } from '@playwright/test';

type ActionString = 'Start' | 'Stop' | 'Delete';

export class VirtualMachinesPage {
  readonly page:            Page;
  readonly table:           Locator;
  readonly virtualMachines: Locator;
  readonly createButton:    Locator;

  constructor(page: Page) {
    this.page = page;
    this.table = page.getByTestId('virtual-machines-table');
    this.createButton = page.getByTestId('create-virtual-machine-button');
    this.virtualMachines = this.table.locator('tr.main-row');
  }

  getVirtualMachineRow(name: string) {
    return this.virtualMachines.filter({ hasText: name });
  }

  getVirtualMachineStatus(name: string) {
    return this.getVirtualMachineRow(name).getByTestId('virtual-machine-status-cell');
  }

  getNamespaceGroup(namespace: string) {
    return this.table.locator('tr.group-row').filter({ hasText: namespace });
  }

  /**
   * Choose an action from the VM's row menu. The menu lists only the actions
   * enabled when it opened, so reopen it until the page has caught up with
   * the VM's last change.
   */
  async clickVirtualMachineAction(name: string, action: ActionString) {
    const menu = this.page.getByTestId('actionmenu');

    await expect(async() => {
      if (await menu.isVisible()) {
        // Clicking outside the menu closes it.
        await menu.locator('.background').click({ position: { x: 1, y: 1 } });
      }
      await this.getVirtualMachineRow(name).locator('.btn.role-multi-action.actions').click();
      await menu.getByText(action, { exact: true }).click({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  }

  /** Click Create and return the Create VM dialog's window. */
  async openCreateDialog(electronApp: ElectronApplication): Promise<VMCreateDialog> {
    const nextWindow = electronApp.waitForEvent('window');

    await this.createButton.click();

    return new VMCreateDialog(await nextWindow);
  }
}

export class VMCreateDialog {
  readonly page:         Page;
  readonly namespace:    Locator;
  readonly newNamespace: Locator;
  readonly name:         Locator;
  readonly template:     Locator;
  readonly showAll:      Locator;
  readonly modeYAML:     Locator;
  readonly yaml:         Locator;
  readonly running:      Locator;
  readonly createButton: Locator;
  readonly cancelButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.namespace = page.getByTestId('vm-create-namespace');
    this.newNamespace = page.getByTestId('vm-create-new-namespace');
    this.name = page.getByTestId('vm-create-name');
    this.template = page.getByTestId('vm-create-template');
    this.showAll = page.getByText('Show all', { exact: true });
    this.modeYAML = page.getByTestId('vm-create-mode-yaml');
    this.yaml = page.getByTestId('vm-create-yaml').locator('.cm-content');
    this.running = page.getByTestId('vm-create-running');
    this.createButton = page.getByTestId('vm-create-create');
    this.cancelButton = page.getByTestId('vm-create-cancel');
  }

  get templateOptions() {
    return this.template.locator('option');
  }

  get namespaceOptions() {
    return this.namespace.locator('option');
  }

  /** Choose "New namespace..." and type the new namespace's name. */
  async fillNewNamespace(name: string) {
    await this.namespace.selectOption({ label: 'New namespace...' });
    await this.newNamespace.fill(name);
  }
}
