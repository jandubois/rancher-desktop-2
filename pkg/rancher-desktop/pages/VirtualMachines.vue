<template>
  <div class="virtual-machines">
    <banner
      v-if="errorMessage"
      color="error"
      data-testid="error-banner"
      @close="SET_ERROR(undefined)"
    >
      {{ errorMessage }}
    </banner>
    <ViewTable
      ref="virtualMachinesTable"
      data-testid="virtual-machines-table"
      table-id="virtualMachines"
      :headers="headers"
      key-field="metadata.uid"
      :rows="rows"
      no-rows-key="virtualMachines.sortableTables.noRows"
      :row-actions="true"
      :paging="true"
      :rows-per-page="10"
      :groupings="groupings"
      default-group-by="group:namespace"
      default-sort-by="Name"
      :loading="!limaVMs"
    >
      <template #col:Name="{ row } : { row: RowItem }">
        <td>
          <a
            class="details-link"
            tabindex="0"
            @click="onVirtualMachineNameClick($event, row)"
            @keydown.enter.prevent="row.openInfo()"
          >
            {{ row.metadata.name }}
          </a>
        </td>
      </template>
      <template #col:Status="{ row } : { row: RowItem }">
        <td data-testid="virtual-machine-status-cell">
          <virtual-machine-status-badge :vm="row.vm" />
        </td>
      </template>
      <template #col:CPUs="{ row } : { row: RowItem }">
        <td data-testid="virtual-machine-cpus-cell">
          <span
            v-if="row.cpus === undefined"
            class="text-muted"
          >&mdash;</span>
          <template v-else>
            {{ row.cpus }}
          </template>
        </td>
      </template>
      <template #col:Memory="{ row } : { row: RowItem }">
        <td data-testid="virtual-machine-memory-cell">
          <span
            v-if="!row.memoryText"
            class="text-muted"
          >&mdash;</span>
          <template v-else>
            {{ row.memoryText }}
          </template>
        </td>
      </template>
      <template #col:Disk="{ row } : { row: RowItem }">
        <td data-testid="virtual-machine-disk-cell">
          <span
            v-if="!row.diskText"
            class="text-muted"
          >&mdash;</span>
          <template v-else>
            {{ row.diskText }}
          </template>
        </td>
      </template>
      <template #col:shell="{ row } : { row: RowItem }">
        <td>
          <shell-session-button
            :open="!!row.vm.status?.shellSessionOpen"
            :disabled="row.status.state !== 'Running'"
            @click="row.openShell()"
          />
        </td>
      </template>
    </ViewTable>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';

import Banner from '@pkg/components/Banner.vue';
import ShellSessionButton from '@pkg/components/ShellSessionButton.vue';
import ViewTable from '@pkg/components/TableViews/ViewTable.vue';
import VirtualMachineStatusBadge from '@pkg/components/VirtualMachineStatusBadge.vue';
import { mapTypedActions, mapTypedMutations, mapTypedState } from '@pkg/entry/store';
import { showDeleteConfirmation } from '@pkg/utils/deleteConfirmation';
import { openOnPlainClick, topmostDrawn } from '@pkg/utils/detailsLink';
import { LimaVMStatus, isAppOwned, limaVMStatus } from '@pkg/utils/limaVMStatus';
import parseQuantity from '@pkg/utils/parseQuantity';
import { switcherQuery } from '@pkg/utils/resourceSwitcher';
import { requestShell } from '@pkg/utils/shellRequest';
import { formatSi } from '@pkg/utils/units';

import type { IoRancherdesktopLimaV1alpha1LimaVM as LimaVM } from '@rdd-client';

interface Action {
  label:       string;
  action:      string;
  enabled:     boolean;
  bulkable:    boolean;
  bulkAction?: string;
}

/**
 * RowItem is one row of the table; `status` replaces the LimaVM's own status
 * with the state derived from it.
 */
interface RowItem {
  metadata:             { uid?: string, name?: string, namespace?: string };
  vm:                   LimaVM;
  status:               LimaVMStatus;
  cpus?:                number;
  memoryBytes:          number;
  memoryText:           string;
  diskBytes:            number;
  diskText:             string;
  availableActions:     Action[];
  startVirtualMachine:  () => Promise<void>;
  stopVirtualMachine:   () => Promise<void>;
  deleteVirtualMachine: (rows?: RowItem[]) => Promise<void>;
  openInfo:             () => void;
  openSelectedInfo:     (rows: RowItem[]) => void;
  openShell:            () => void;
}

/** Return a quantity's bytes and its text in binary units; [0, ''] if it is missing, zero or invalid. */
function formatQuantity(quantity: string | number | undefined): [number, string] {
  try {
    const bytes = parseQuantity(quantity);

    if (bytes > 0) {
      return [bytes, formatSi(bytes, { increment: 1024, suffix: 'iB', maxPrecision: 1 })];
    }
  } catch {
    // An unparseable quantity shows as missing.
  }
  return [0, ''];
}

export default defineComponent({
  name:       'VirtualMachines',
  components: {
    Banner, ShellSessionButton, ViewTable, VirtualMachineStatusBadge,
  },
  computed:   {
    ...mapTypedState('rdd', ['error', 'limaVMs']),
    groupings() {
      return [{ value: 'namespace', label: this.t('virtualMachines.table.group.namespace'), field: 'metadata.namespace' }];
    },
    headers() {
      return [
        {
          name:  'Name',
          label: this.t('virtualMachines.table.header.name'),
          value: 'metadata.name',
          sort:  ['metadata.name', 'metadata.namespace'],
        },
        {
          name:  'Status',
          label: this.t('virtualMachines.table.header.status'),
          value: (row: RowItem) => this.t(`virtualMachines.status.${ row.status.state.toLowerCase() }`),
          sort:  ['status.state', 'metadata.namespace', 'metadata.name'],
        },
        {
          name:  'CPUs',
          label: this.t('virtualMachines.table.header.cpus'),
          sort:  ['cpus', 'metadata.namespace', 'metadata.name'],
        },
        {
          name:  'Memory',
          label: this.t('virtualMachines.table.header.memory'),
          value: 'memoryText',
          sort:  ['memoryBytes', 'metadata.namespace', 'metadata.name'],
        },
        {
          name:  'Disk',
          label: this.t('virtualMachines.table.header.disk'),
          value: 'diskText',
          sort:  ['diskBytes', 'metadata.namespace', 'metadata.name'],
        },
        {
          name: 'shell', label: '', tableViews: false, width: 40,
        },
      ];
    },
    rows(): RowItem[] {
      return (this.limaVMs ?? []).map((vm) => {
        const [memoryBytes, memoryText] = formatQuantity(vm.status?.memory);
        const [diskBytes, diskText] = formatQuantity(vm.status?.disk);
        const status = limaVMStatus(vm);
        const namespace = vm.metadata?.namespace ?? '';
        const name = vm.metadata?.name ?? '';

        return {
          metadata: {
            uid: vm.metadata?.uid, name, namespace,
          },
          vm,
          status,
          cpus:                 vm.status?.cpus,
          memoryBytes,
          memoryText,
          diskBytes,
          diskText,
          availableActions:     this.getVirtualMachineActions(vm, status),
          startVirtualMachine:  () => this.limaVMSetRunning({ namespace, name, running: true }),
          stopVirtualMachine:   () => this.limaVMSetRunning({ namespace, name, running: false }),
          openInfo:             () => this.openDetails(namespace, name),
          openSelectedInfo:     (selection: RowItem[]) => this.openSelectedInfo(selection),
          openShell:            () => this.openShell(namespace, name),
          deleteVirtualMachine: async(rows?: RowItem[]) => {
            // The context menu passes the table's live selection, and the
            // dialog leaves the table usable. Copy it so that changing the
            // selection while the dialog is open does not alter which VMs get
            // deleted. The page shows every namespace at once, so the dialog
            // names each VM with its namespace.
            const targets = rows?.length ? rows.map(row => row.metadata) : [{ namespace, name }];

            if (await this.confirmDelete(targets.map(target => `${ target.namespace }/${ target.name }`))) {
              await Promise.all(targets.map(target => this.limaVMDelete({
                namespace: target.namespace ?? '', name: target.name ?? '',
              })));
            }
          },
        };
      });
    },
    errorMessage(): string | null {
      return this.error ? `${ this.error }` : null;
    },
  },
  beforeMount() {
    // The header's Create button reads the template library, host sizes and namespaces.
    this.watchResources(['limaVMs', 'limaTemplates', 'hostInfos', 'namespaces']).catch(error => this.SET_ERROR(error));
  },
  mounted() {
    this.setHeader({ titleKey: 'virtualMachines.title', action: 'VirtualMachinesButtonCreate' });
  },
  beforeUnmount() {
    this.unwatchResources(['limaVMs', 'limaTemplates', 'hostInfos', 'namespaces']);
  },
  methods: {
    ...mapTypedActions('page', ['setHeader']),
    ...mapTypedActions('rdd', ['limaVMDelete', 'limaVMSetRunning', 'watchResources', 'unwatchResources']),
    ...mapTypedMutations('rdd', ['SET_ERROR']),
    /**
     * Return the row menu and bulk actions for a LimaVM. Start and Stop set
     * `spec.running`, so each is enabled only when it would change that
     * field. Delete also needs a VM that has stopped, has failed or has not
     * been created yet. These three leave the App's own VM alone. Info and
     * Shell do not change the VM, so they work for the App's VM too. Info is
     * enabled in every state, and Shell needs a running VM.
     */
    getVirtualMachineActions(vm: LimaVM, status: LimaVMStatus): Action[] {
      const editable = !isAppOwned(vm);
      const running = !!vm.spec?.running;
      const atRest = ['Stopped', 'Pending', 'Failed'].includes(status.state);

      return [
        {
          label:      this.t('virtualMachines.action.info'),
          action:     'openInfo',
          enabled:    true,
          bulkable:   true,
          bulkAction: 'openSelectedInfo',
        },
        {
          label:    this.t('virtualMachines.action.start'),
          action:   'startVirtualMachine',
          enabled:  editable && !running,
          bulkable: true,
        },
        {
          label:    this.t('virtualMachines.action.stop'),
          action:   'stopVirtualMachine',
          enabled:  editable && running,
          bulkable: true,
        },
        {
          label:      this.t('virtualMachines.action.delete'),
          action:     'deleteVirtualMachine',
          enabled:    editable && !running && atRest,
          bulkable:   true,
          bulkAction: 'deleteVirtualMachine',
        },
        {
          label:    this.t('virtualMachines.action.shell'),
          action:   'openShell',
          enabled:  status.state === 'Running',
          bulkable: false,
        },
      ];
    },
    onVirtualMachineNameClick(event: MouseEvent, row: RowItem) {
      openOnPlainClick(event, () => row.openInfo());
    },
    /**
     * Open the details page for the given VM nearest the top of the table.
     * VM names are unique only within a namespace, so match by uid.
     */
    openSelectedInfo(rows: RowItem[]) {
      const shown: RowItem[] = (this.$refs.virtualMachinesTable as any)?.shownRows ?? [];
      const { namespace, name } = topmostDrawn(shown, rows, row => row.metadata.uid).metadata;

      this.openDetails(namespace ?? '', name ?? '');
    },
    openShell(namespace: string, name: string) {
      requestShell(`${ namespace }/${ name }`);
      this.openDetails(namespace, name, '#tab-shell');
    },
    /**
     * Open the VM's details page. When rows are selected in the table, the
     * page opens with its switcher list showing those VMs and this one.
     */
    openDetails(namespace: string, name: string, hash?: string) {
      const selected: RowItem[] = (this.$refs.virtualMachinesTable as any)?.selectedRows ?? [];
      const query = switcherQuery(selected.map(row => `${ row.metadata.namespace }/${ row.metadata.name }`), `${ namespace }/${ name }`);

      this.$router.push({
        name: 'virtual-machine-info', params: { namespace, name }, query, hash,
      });
    },
    /**
     * Ask the user to confirm deleting the named virtual machines.
     */
    async confirmDelete(names: string[]): Promise<boolean> {
      return await showDeleteConfirmation({
        title:   this.t('virtualMachines.confirmDelete.title'),
        message: this.t('virtualMachines.confirmDelete.message', { count: names.length }),
        confirm: this.t('virtualMachines.confirmDelete.confirm'),
        cancel:  this.t('generic.cancel'),
        names,
      });
    },
  },
});
</script>
