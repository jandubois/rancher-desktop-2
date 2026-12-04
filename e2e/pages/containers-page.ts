import { Locator, Page, expect } from '@playwright/test';

import type { ElectronApplication } from '@playwright/test';

type ActionString = 'info' | 'stop' | 'restart' | 'start' | 'delete';

export class ContainersPage {
  readonly page:              Page;
  readonly table:             Locator;
  readonly containers:        Locator;
  readonly namespaceSelector: Locator;
  readonly createButton:      Locator;

  constructor(page: Page) {
    this.page = page;
    this.table = page.locator('.sortable-table');
    this.containers = this.table.locator(`tr.main-row[data-node-id]`);
    this.namespaceSelector = page.locator('.select-namespace');
    this.createButton = page.getByTestId('create-container-button');
  }

  getContainerRow(containerId: string) {
    return this.table.locator(`tr.main-row[data-node-id="${ containerId }"]`);
  }

  async waitForContainerToAppear(containerId: string, timeout = 30_000) {
    const containerRow = this.getContainerRow(containerId);
    await expect(containerRow).toBeVisible({ timeout });
    return containerRow;
  }

  async clickContainerAction(containerId: string, action: ActionString) {
    const containerRow = this.getContainerRow(containerId);
    // The action button is in the actions column with class 'btn role-multi-action'
    await containerRow.locator('.btn.role-multi-action').click();

    // Wait for the action menu to appear and click the action by text
    const actionText = {
      info:    'Info',
      stop:    'Stop',
      restart: 'Restart',
      start:   'Start',
      delete:  'Delete',
    }[action];

    const actionLocator = this.page
      .getByTestId('actionmenu')
      .getByText(actionText, { exact: true });
    await actionLocator.click();
  }

  async viewContainerInfo(containerId: string) {
    await this.clickContainerAction(containerId, 'info');
  }

  async stopContainer(containerId: string) {
    await this.clickContainerAction(containerId, 'stop');
  }

  async restartContainer(containerId: string) {
    await this.clickContainerAction(containerId, 'restart');
  }

  async startContainer(containerId: string) {
    await this.clickContainerAction(containerId, 'start');
  }

  async deleteContainer(containerId: string) {
    await this.clickContainerAction(containerId, 'delete');
  }

  async getContainerCount(): Promise<number> {
    const rows = this.table.locator('tr.main-row');
    return await rows.count();
  }

  // Waits only for the table element; its rows can arrive after this returns.
  async waitForTableToLoad() {
    await this.table.waitFor({ state: 'visible' });
  }

  /** Click Create and return the Create container dialog's window. */
  async openCreateDialog(electronApp: ElectronApplication): Promise<ContainerCreateDialog> {
    const nextWindow = electronApp.waitForEvent('window');

    await this.createButton.click();

    return new ContainerCreateDialog(await nextWindow);
  }
}

export class ContainerCreateDialog {
  readonly page:         Page;
  readonly image:        Locator;
  readonly name:         Locator;
  readonly ports:        Locator;
  readonly env:          Locator;
  readonly createButton: Locator;
  readonly cancelButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.image = page.getByTestId('container-create-image');
    this.name = page.getByTestId('container-create-name');
    this.ports = page.getByTestId('container-create-ports');
    this.env = page.getByTestId('container-create-env');
    this.createButton = page.getByTestId('container-create-create');
    this.cancelButton = page.getByTestId('container-create-cancel');
  }

  /** Add a port row and fill it. */
  async addPort(hostPort: string, containerPort: string, protocol: 'tcp' | 'udp') {
    await this.ports.getByTestId('row-list-add').click();
    const row = this.ports.locator('.row').last();

    await row.getByTestId('container-create-host-port').fill(hostPort);
    await row.getByTestId('container-create-container-port').fill(containerPort);
    await row.getByTestId('container-create-protocol').selectOption(protocol);
  }

  /** Add an environment variable row and fill it. */
  async addEnv(name: string, value: string) {
    await this.env.getByTestId('row-list-add').click();
    const row = this.env.locator('.row').last();

    await row.getByTestId('container-create-env-name').fill(name);
    await row.getByTestId('container-create-env-value').fill(value);
  }
}
