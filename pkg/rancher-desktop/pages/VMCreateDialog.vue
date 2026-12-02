<script lang="ts">
import os from 'os';

import { defineComponent } from 'vue';

import RdInput from '@pkg/components/RdInput.vue';
import RdSelect from '@pkg/components/RdSelect.vue';
import ShowAllSelect from '@pkg/components/ShowAllSelect.vue';
import SystemPreferences from '@pkg/components/SystemPreferences.vue';
import Checkbox from '@pkg/components/form/Checkbox.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';
import {
  VMCreateDialogOptions, VMCreateDialogResult, defaultVMName, validateDiskSize, validateNewNamespace, validateVMName,
} from '@pkg/utils/vmCreateDialog';

type Field = 'newNamespace' | 'name' | 'disk';

/** The namespace select's value for "New namespace..."; no namespace name contains a colon. */
const NEW_NAMESPACE = ':new';

export default defineComponent({
  name:       'vm-create-dialog',
  components: {
    Checkbox, RdFieldset, RdInput, RdSelect, ShowAllSelect, SystemPreferences,
  },
  layout: 'dialog',

  data() {
    const templates: VMCreateDialogOptions['templates'] = { curated: [], all: [] };
    const touched: Partial<Record<Field, boolean>> = {};

    return {
      ready:         false,
      templates,
      existing:      [] as string[],
      namespaces:    [] as string[],
      hostCpus:      1,
      hostMemoryGiB: 2,
      supportsSizes: false,
      namespace:     NEW_NAMESPACE,
      newNamespace:  '',
      name:          '',
      template:      '',
      cpus:          2,
      memory:        4,
      disk:          100,
      running:       true,
      touched,
    };
  },

  computed: {
    newNamespaceValue(): string {
      return NEW_NAMESPACE;
    },
    createNamespace(): boolean {
      return this.namespace === NEW_NAMESPACE;
    },
    defaultName(): string {
      return defaultVMName(this.template, this.existing);
    },
    /** The name to check and send on Create.  `name` holds only what the user typed. */
    vmName(): string {
      return this.name || this.defaultName;
    },
    errors(): Record<Field, string | undefined> {
      return {
        newNamespace: this.createNamespace ? validateNewNamespace(this.newNamespace, this.namespaces) : undefined,
        name:         validateVMName(this.vmName, this.existing),
        disk:         this.supportsSizes ? validateDiskSize(this.disk) : undefined,
      };
    },
    isValid(): boolean {
      return !!this.template && Object.values(this.errors).every(error => !error);
    },
  },

  mounted() {
    ipcRenderer.on('dialog/options', (_event, options: VMCreateDialogOptions) => {
      const { curated, all } = options.templates;
      const defaults = options.defaults ?? {};

      this.templates = options.templates;
      this.existing = options.existing;
      this.namespaces = options.namespaces;
      this.hostCpus = options.hostCpus;
      this.hostMemoryGiB = options.hostMemoryGiB;
      this.supportsSizes = options.supportsSizes;
      this.namespace = [defaults.namespace, 'default', options.namespaces[0]]
        .find(namespace => namespace && options.namespaces.includes(namespace)) ?? NEW_NAMESPACE;
      this.name = defaults.name ?? this.name;
      this.template = defaults.template ?? (curated.includes('fedora') ? 'fedora' : curated[0] ?? all[0] ?? '');
      this.cpus = defaults.cpus ?? this.cpus;
      this.memory = defaults.memory ?? this.memory;
      this.disk = defaults.disk ?? this.disk;
      this.running = defaults.running ?? this.running;
      this.ready = true;
      ipcRenderer.send('dialog/ready');
    });

    ipcRenderer.send('dialog/mounted');
  },

  beforeUnmount() {
    ipcRenderer.removeAllListeners('dialog/options');
  },

  methods: {
    update(field: Field, value: string) {
      if (field === 'disk') {
        this.disk = value === '' ? NaN : Number(value);
      } else {
        this[field] = value;
      }
      this.touched[field] = true;
    },
    errorText(field: Field) {
      const error = this.errors[field];

      if (!error || !this.touched[field]) {
        return '';
      }

      return this.t(`virtualMachines.create.error.${ error }`, { name: this.vmName, namespace: this.newNamespace });
    },
    create() {
      if (!this.isValid) {
        return;
      }
      const result: VMCreateDialogResult = {
        namespace:       this.createNamespace ? this.newNamespace : this.namespace,
        createNamespace: this.createNamespace,
        name:            this.vmName,
        template:        this.template,
        running:         this.running,
      };

      if (this.supportsSizes) {
        Object.assign(result, { cpus: this.cpus, memory: this.memory, disk: this.disk });
      }
      ipcRenderer.send('dialog/close', result);
    },
    cancel() {
      ipcRenderer.send('dialog/close');
    },
    isDarwin() {
      return os.platform().startsWith('darwin');
    },
  },
});
</script>

<template>
  <div
    v-if="ready"
    class="vm-create-dialog"
  >
    <rd-fieldset :legend-text="t('generic.namespace')">
      <rd-select
        data-testid="vm-create-namespace"
        :model-value="namespace"
        @input="namespace = $event"
      >
        <option
          v-for="option in namespaces"
          :key="option"
          :value="option"
        >
          {{ option }}
        </option>
        <option :value="newNamespaceValue">
          {{ t('virtualMachines.create.newNamespace') }}
        </option>
      </rd-select>
      <template v-if="createNamespace">
        <rd-input
          data-testid="vm-create-new-namespace"
          class="new-namespace"
          :aria-label="t('virtualMachines.create.newNamespaceName')"
          :placeholder="t('virtualMachines.create.newNamespaceName')"
          :value="newNamespace"
          @input="update('newNamespace', $event.target.value)"
        />
        <div
          v-if="errorText('newNamespace')"
          class="error"
        >
          {{ errorText('newNamespace') }}
        </div>
      </template>
    </rd-fieldset>
    <rd-fieldset :legend-text="t('virtualMachines.create.template')">
      <show-all-select
        v-model="template"
        data-testid="vm-create-template"
        :curated="templates.curated"
        :all="templates.all"
      />
    </rd-fieldset>
    <rd-fieldset :legend-text="t('virtualMachines.create.name')">
      <rd-input
        data-testid="vm-create-name"
        :placeholder="defaultName"
        :value="name"
        @input="update('name', $event.target.value)"
      />
      <div
        v-if="errorText('name')"
        class="error"
      >
        {{ errorText('name') }}
      </div>
    </rd-fieldset>
    <template v-if="supportsSizes">
      <system-preferences
        data-testid="vm-create-sizes"
        :memory-in-g-b="memory"
        :number-c-p-us="cpus"
        :avail-memory-in-g-b="hostMemoryGiB"
        :avail-num-c-p-us="hostCpus"
        :reserved-memory-in-g-b="6"
        :reserved-num-c-p-us="1"
        @update:memory="memory = $event"
        @update:cpu="cpus = $event"
      />
      <rd-fieldset :legend-text="t('virtualMachines.create.disk')">
        <div class="disk-row">
          <rd-input
            data-testid="vm-create-disk"
            type="number"
            min="1"
            step="1"
            :value="disk"
            @input="update('disk', $event.target.value)"
          />
        </div>
        <div
          v-if="errorText('disk')"
          class="error"
        >
          {{ errorText('disk') }}
        </div>
      </rd-fieldset>
    </template>
    <checkbox
      data-testid="vm-create-running"
      :value="running"
      :label="t('virtualMachines.create.running')"
      @update:value="running = $event"
    />
    <div
      class="actions"
      :class="{ 'actions-reverse': isDarwin() }"
    >
      <button
        data-testid="vm-create-create"
        class="btn role-primary"
        :disabled="!isValid"
        @click="create"
      >
        {{ t('virtualMachines.create.create') }}
      </button>
      <button
        data-testid="vm-create-cancel"
        class="btn role-secondary"
        @click="cancel"
      >
        {{ t('generic.cancel') }}
      </button>
    </div>
  </div>
</template>

<style lang="scss" scoped>
  .vm-create-dialog {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    width: 32rem;
  }

  .new-namespace {
    padding-top: 0.5rem;
  }

  .disk-row {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 0.5rem;

    // Scoped styles reach only RdInput's root element, not its <input>.
    // About five digits wide, leaving the rest of the row free.
    :deep(input) {
      width: 7rem;
    }
  }

  .error {
    color: var(--error);
    padding-top: 0.25rem;
  }

  .actions {
    display: flex;
    flex-direction: row;
    justify-content: flex-end;
    gap: 0.25rem;
    padding-top: 1rem;
  }

  .actions-reverse {
    justify-content: flex-start;
    flex-direction: row-reverse;
  }
</style>
