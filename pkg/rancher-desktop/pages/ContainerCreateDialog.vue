<!--
  -- SPDX-License-Identifier: Apache-2.0
  -- SPDX-FileCopyrightText: SUSE LLC
  -- SPDX-FileCopyrightText: The Rancher Desktop Authors
  -->

<script lang="ts">
import os from 'os';

import { defineComponent } from 'vue';

import DialogActions from '@pkg/components/DialogActions.vue';
import RdInput from '@pkg/components/RdInput.vue';
import RdSelect from '@pkg/components/RdSelect.vue';
import Checkbox from '@pkg/components/form/Checkbox.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';
import RowList from '@pkg/components/form/RowList.vue';
import {
  ContainerCreateDialogOptions, ContainerCreateDialogResult, ContainerCreateForm, ContainerCreateFormErrors,
  EnvRow, MountRow, PortRow, RestartPolicy, containerCreateSpec, isFormValid, validateContainerCreateForm,
} from '@pkg/utils/containerCreateDialog';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';

type Field = 'image' | 'name' | 'command';
type RowListName = 'ports' | 'env' | 'mounts';

/** The values that a new row starts with, for each row list. */
const newRows: { ports: PortRow, env: EnvRow, mounts: MountRow } = {
  ports:  { hostPort: '', containerPort: '', protocol: 'tcp' },
  env:    { name: '', value: '' },
  mounts: { source: '', target: '', readOnly: false },
};

/** Each restart policy, with the key of its label under `containers.create.restartPolicy`. */
const restartPolicies: { value: RestartPolicy, label: string }[] = [
  { value: 'no', label: 'never' },
  { value: 'always', label: 'always' },
  { value: 'on-failure', label: 'onFailure' },
  { value: 'unless-stopped', label: 'unlessStopped' },
];

export default defineComponent({
  name:       'container-create-dialog',
  components: {
    Checkbox, DialogActions, RdFieldset, RdInput, RdSelect, RowList,
  },
  layout: 'dialog',

  data() {
    const restartPolicy = 'no' as RestartPolicy;
    // Marks the fields that the user has edited, by field name, and each
    // edited row as `<list>.<row id>`.
    const touched: Record<string, boolean> = {};

    return {
      ready:         false,
      namespace:     undefined as string | undefined,
      images:        [] as string[],
      existing:      [] as string[],
      image:         '',
      name:          '',
      command:       '',
      ports:         [] as (PortRow & { id: number })[],
      env:           [] as (EnvRow & { id: number })[],
      mounts:        [] as (MountRow & { id: number })[],
      restartPolicy,
      start:         true,
      nextRowId:     0,
      touched,
      formMaxHeight: undefined as number | undefined,
    };
  },

  computed: {
    form(): ContainerCreateForm {
      return {
        image:         this.image,
        name:          this.name,
        command:       this.command,
        ports:         this.ports,
        env:           this.env,
        mounts:        this.mounts,
        restartPolicy: this.restartPolicy,
        start:         this.start,
      };
    },
    errors(): ContainerCreateFormErrors {
      return validateContainerCreateForm(this.form, this.existing, os.platform());
    },
    isValid(): boolean {
      return isFormValid(this.errors);
    },
    restartPolicies(): typeof restartPolicies {
      return restartPolicies;
    },
    /** Only folders in the home folder reach the VM on macOS and Linux. */
    showHomeHint(): boolean {
      return os.platform() !== 'win32';
    },
  },

  mounted() {
    ipcRenderer.on('dialog/options', (_event, options: ContainerCreateDialogOptions) => {
      this.namespace = options.namespace;
      this.images = options.images;
      this.existing = options.existing;
      this.ready = true;
      ipcRenderer.send('dialog/ready');
    });

    ipcRenderer.send('dialog/mounted');

    // RowList renders the rows, so adding a row or showing a row's error
    // re-renders RowList but not this component.  An `updated` hook here
    // would miss those changes, so watch the state instead.
    this.$watch(() => [this.ready, this.form, this.touched], () => this.fitFormToScreen(), { deep: true, flush: 'post' });
  },

  beforeUnmount() {
    ipcRenderer.removeAllListeners('dialog/options');
  },

  methods: {
    /**
     * Limit the form's height so that the window fits the screen's work area
     * and the footer stays visible while the form scrolls.  The main process
     * moves the window up to keep it inside the work area.
     */
    fitFormToScreen() {
      const form = this.$refs.form as HTMLElement | undefined;

      if (!form) {
        return;
      }
      const bottomMargin = 16;
      const titleBar = window.outerHeight - window.innerHeight;
      // The limit can't come from the viewport.  The window sizes itself to the
      // page's preferred size, so a limit based on the viewport would hold the
      // window at its current height, and the window would stop growing.
      const room = screen.availHeight - titleBar - bottomMargin;
      // Everything on the page apart from the form: padding, gap and footer.
      const rest = document.body.offsetHeight - form.offsetHeight;
      const maxHeight = Math.max(0, Math.floor(room - rest));

      if (maxHeight !== this.formMaxHeight) {
        this.formMaxHeight = maxHeight;
      }
    },
    update(field: Field, value: string) {
      this[field] = value;
      this.touched[field] = true;
    },
    updateRow<L extends RowListName>(list: L, index: number, field: string, value: string | boolean) {
      const row = this[list][index] as Record<string, unknown> & { id: number };

      row[field] = value;
      this.touched[`${ list }.${ row.id }`] = true;
    },
    addRow(list: RowListName) {
      (this[list] as { id: number }[]).push({ ...newRows[list], id: this.nextRowId++ });
    },
    removeRow(list: RowListName, index: number) {
      this[list].splice(index, 1);
    },
    message(error: string | undefined, values: Record<string, string> = {}) {
      return error ? this.t(`containers.create.error.${ error }`, values) : '';
    },
    errorText(field: Field) {
      return this.touched[field] ? this.message(this.errors[field], { name: this.name }) : '';
    },
    /**
     * The distinct error messages of a row.  They show once the user has
     * edited any field of the row, so that the user learns why Create is
     * disabled even when the error is on a field they haven't touched.
     */
    rowErrorTexts(list: RowListName, index: number): string[] {
      const row = this[list][index] as Record<string, unknown> & { id: number };

      if (!this.touched[`${ list }.${ row.id }`]) {
        return [];
      }
      const errors = this.errors[list][index] as Record<string, string | undefined>;
      const values = {
        name: String(row.name ?? ''),
        port: String(Number(row.hostPort)),
      };
      const texts = Object.values(errors).filter(error => error).map(error => this.message(error, values));

      return [...new Set(texts)];
    },
    async browse(index: number) {
      const row = this.mounts[index];
      const folder = await ipcRenderer.invoke('dialog/pick-directory', row.source || undefined);

      if (folder) {
        this.updateRow('mounts', index, 'source', folder);
      }
    },
    create() {
      if (!this.isValid) {
        return;
      }
      const result: ContainerCreateDialogResult = { spec: containerCreateSpec(this.form, this.namespace) };

      ipcRenderer.send('dialog/close', result);
    },
    cancel() {
      ipcRenderer.send('dialog/close');
    },
  },
});
</script>

<template>
  <div
    v-if="ready"
    class="container-create-dialog"
  >
    <div
      ref="form"
      data-testid="container-create-form"
      class="form"
      :style="formMaxHeight === undefined ? {} : { maxHeight: `${formMaxHeight}px` }"
    >
      <rd-fieldset
        v-if="namespace"
        :legend-text="t('generic.namespace')"
      >
        <span data-testid="container-create-namespace">{{ namespace }}</span>
      </rd-fieldset>
      <rd-fieldset :legend-text="t('containers.create.image')">
        <rd-input
          data-testid="container-create-image"
          list="container-create-images"
          :placeholder="t('containers.create.imagePlaceholder')"
          :value="image"
          @input="update('image', $event.target.value)"
        />
        <datalist id="container-create-images">
          <option
            v-for="option in images"
            :key="option"
            :value="option"
          />
        </datalist>
        <div
          v-if="errorText('image')"
          class="error"
        >
          {{ errorText('image') }}
        </div>
      </rd-fieldset>
      <rd-fieldset :legend-text="t('containers.create.name')">
        <rd-input
          data-testid="container-create-name"
          :placeholder="t('containers.create.namePlaceholder')"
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
      <rd-fieldset :legend-text="t('containers.create.command')">
        <rd-input
          data-testid="container-create-command"
          :placeholder="t('containers.create.commandPlaceholder')"
          :value="command"
          @input="update('command', $event.target.value)"
        />
        <div
          v-if="errorText('command')"
          class="error"
        >
          {{ errorText('command') }}
        </div>
      </rd-fieldset>
      <rd-fieldset :legend-text="t('containers.create.ports')">
        <row-list
          data-testid="container-create-ports"
          :rows="ports"
          :add-label="t('containers.create.addPort')"
          :remove-label="t('containers.create.removePort')"
          @add="addRow('ports')"
          @remove="removeRow('ports', $event)"
        >
          <template #row="{ row, index }">
            <div class="fields">
              <rd-input
                data-testid="container-create-host-port"
                class="port"
                inputmode="numeric"
                :aria-label="t('containers.create.hostPort')"
                :placeholder="t('containers.create.hostPort')"
                :value="row.hostPort"
                @input="updateRow('ports', index, 'hostPort', $event.target.value)"
              />
              <span class="separator">&rarr;</span>
              <rd-input
                data-testid="container-create-container-port"
                class="port"
                inputmode="numeric"
                :aria-label="t('containers.create.containerPort')"
                :placeholder="t('containers.create.containerPort')"
                :value="row.containerPort"
                @input="updateRow('ports', index, 'containerPort', $event.target.value)"
              />
              <rd-select
                data-testid="container-create-protocol"
                class="protocol"
                :aria-label="t('containers.create.protocol')"
                :model-value="row.protocol"
                @input="updateRow('ports', index, 'protocol', $event)"
              >
                <option value="tcp">
                  tcp
                </option>
                <option value="udp">
                  udp
                </option>
              </rd-select>
            </div>
            <div
              v-for="text in rowErrorTexts('ports', index)"
              :key="text"
              class="error"
            >
              {{ text }}
            </div>
          </template>
        </row-list>
      </rd-fieldset>
      <rd-fieldset :legend-text="t('containers.create.env')">
        <row-list
          data-testid="container-create-env"
          :rows="env"
          :add-label="t('containers.create.addEnv')"
          :remove-label="t('containers.create.removeEnv')"
          @add="addRow('env')"
          @remove="removeRow('env', $event)"
        >
          <template #row="{ row, index }">
            <div class="fields">
              <rd-input
                data-testid="container-create-env-name"
                :aria-label="t('containers.create.envName')"
                :placeholder="t('containers.create.envName')"
                :value="row.name"
                @input="updateRow('env', index, 'name', $event.target.value)"
              />
              <span class="separator">=</span>
              <rd-input
                data-testid="container-create-env-value"
                :aria-label="t('containers.create.envValue')"
                :placeholder="t('containers.create.envValue')"
                :value="row.value"
                @input="updateRow('env', index, 'value', $event.target.value)"
              />
            </div>
            <div
              v-for="text in rowErrorTexts('env', index)"
              :key="text"
              class="error"
            >
              {{ text }}
            </div>
          </template>
        </row-list>
      </rd-fieldset>
      <rd-fieldset :legend-text="t('containers.create.mounts')">
        <row-list
          data-testid="container-create-mounts"
          :rows="mounts"
          :add-label="t('containers.create.addMount')"
          :remove-label="t('containers.create.removeMount')"
          @add="addRow('mounts')"
          @remove="removeRow('mounts', $event)"
        >
          <template #row="{ row, index }">
            <div class="fields">
              <rd-input
                data-testid="container-create-mount-source"
                :aria-label="t('containers.create.mountSource')"
                :placeholder="t('containers.create.mountSource')"
                :value="row.source"
                @input="updateRow('mounts', index, 'source', $event.target.value)"
              />
              <button
                data-testid="container-create-mount-browse"
                class="btn btn-sm role-secondary"
                @click="browse(index)"
              >
                {{ t('containers.create.browse') }}
              </button>
            </div>
            <div class="fields">
              <span class="separator">&rarr;</span>
              <rd-input
                data-testid="container-create-mount-target"
                :aria-label="t('containers.create.mountTarget')"
                :placeholder="t('containers.create.mountTarget')"
                :value="row.target"
                @input="updateRow('mounts', index, 'target', $event.target.value)"
              />
              <checkbox
                data-testid="container-create-mount-read-only"
                class="read-only"
                :value="row.readOnly"
                :label="t('containers.create.readOnly')"
                @update:value="updateRow('mounts', index, 'readOnly', $event)"
              />
            </div>
            <div
              v-for="text in rowErrorTexts('mounts', index)"
              :key="text"
              class="error"
            >
              {{ text }}
            </div>
          </template>
        </row-list>
        <div
          v-if="showHomeHint"
          data-testid="container-create-mounts-hint"
          class="hint"
        >
          {{ t('containers.create.mountsHint') }}
        </div>
      </rd-fieldset>
      <rd-fieldset :legend-text="t('containers.create.restart')">
        <rd-select
          data-testid="container-create-restart"
          :model-value="restartPolicy"
          @input="restartPolicy = $event"
        >
          <option
            v-for="policy in restartPolicies"
            :key="policy.value"
            :value="policy.value"
          >
            {{ t(`containers.create.restartPolicy.${policy.label}`) }}
          </option>
        </rd-select>
      </rd-fieldset>
    </div>
    <div class="footer">
      <checkbox
        data-testid="container-create-start"
        :value="start"
        :label="t('containers.create.start')"
        @update:value="start = $event"
      />
      <dialog-actions>
        <button
          data-testid="container-create-create"
          class="btn role-primary"
          :disabled="!isValid"
          @click="create"
        >
          {{ t('containers.create.create') }}
        </button>
        <button
          data-testid="container-create-cancel"
          class="btn role-secondary"
          @click="cancel"
        >
          {{ t('generic.cancel') }}
        </button>
      </dialog-actions>
    </div>
  </div>
</template>

<style lang="scss" scoped>
  .container-create-dialog {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    width: 32rem;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    overflow-y: auto;
    // The scroll area clips anything outside it, the inputs' focus rings
    // included.  The padding leaves room for the rings, and the negative
    // margin keeps the fields where they would sit without the padding.
    padding: 0.25rem;
    margin: -0.25rem;
  }

  .footer {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    border-top: 1px solid var(--border);
    padding-top: 1rem;
  }

  .fields + .fields {
    margin-top: 0.5rem;
  }

  .fields {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 0.5rem;

    > * {
      flex: 1;
      min-width: 0;
    }

    > .separator, > button, > .read-only {
      flex: none;
    }

    > .protocol {
      flex: none;

      :deep(select) {
        // Fits "tcp" or "udp" and the chevron.
        width: 5.5rem;
      }
    }

    > .port {
      flex: none;

      // Scoped styles reach only RdInput's root element, not its <input>.
      :deep(input) {
        // About five digits wide.
        width: 6rem;
      }
    }
  }

  .error {
    color: var(--error);
    padding-top: 0.25rem;
  }

  .hint {
    color: var(--muted);
    padding-top: 0.5rem;
  }
</style>
