<script lang="ts">
import { defineComponent } from 'vue';

import DialogActions from '@pkg/components/DialogActions.vue';
import RdInput from '@pkg/components/RdInput.vue';
import RdSelect from '@pkg/components/RdSelect.vue';
import ShowAllSelect from '@pkg/components/ShowAllSelect.vue';
import SystemPreferences from '@pkg/components/SystemPreferences.vue';
import Checkbox from '@pkg/components/form/Checkbox.vue';
import RdFieldset from '@pkg/components/form/RdFieldset.vue';
import ScriptEditor from '@pkg/components/form/ScriptEditor.vue';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';
import { limaVMSizes } from '@pkg/utils/limaVMSizes';
import {
  LimaVMTemplateLimits, LimaVMTemplateOptions, limaVMTemplate, limaVMTemplateSyntaxError, limaVMTemplateValues,
} from '@pkg/utils/limaVMTemplate';
import {
  VMCreateDialogOptions, VMCreateDialogResult, defaultVMName, templateCheckMessage, validateDiskSize, validateNewNamespace, validateVMName,
} from '@pkg/utils/vmCreateDialog';

type Field = 'newNamespace' | 'name' | 'disk';

/** The namespace select's value for "New namespace..."; no namespace name contains a colon. */
const NEW_NAMESPACE = ':new';

/** How long the overlay must stay unchanged before the dialog checks it. */
const CHECK_DELAY = 500;

/** How long the dialog waits before it repeats a check that failed for a reason other than the template. */
const CHECK_RETRY_DELAY = 3000;

/**
 * Whether a failed check may pass when repeated, because the failure was not
 * about the template.  That covers an error without an HTTP status (such as a
 * dropped connection while rdd restarts), a server error, and too many
 * requests.
 */
function isTemporaryCheckError(error: unknown): boolean {
  const code = (error as { code?: unknown } | undefined)?.code;

  return typeof code !== 'number' || code >= 500 || code === 429;
}

export default defineComponent({
  name:       'vm-create-dialog',
  components: {
    Checkbox, DialogActions, RdFieldset, RdInput, RdSelect, ScriptEditor, ShowAllSelect, SystemPreferences,
  },
  layout: 'dialog',

  data() {
    const templates: VMCreateDialogOptions['templates'] = { curated: [], all: [] };
    const touched: Partial<Record<Field, boolean>> = {};
    const otherVirtualMachines = limaVMSizes([]);

    return {
      ready:           false,
      templates,
      existing:        [] as string[],
      namespaces:      [] as string[],
      hostCpus:        1,
      hostMemoryGiB:   2,
      otherVirtualMachines,
      supportsSizes:   false,
      namespace:       NEW_NAMESPACE,
      newNamespace:    '',
      name:            '',
      template:        '',
      cpus:            2,
      memory:          4,
      disk:            100,
      running:         true,
      touched,
      mode:            'form',
      /** The YAML editor's text; null until the user first switches to YAML. */
      yamlText:        null as string | null,
      /** The YAML editor's height in pixels, so the controls below it stay put. */
      editorHeight:    0,
      /** The overlay that last passed its check. */
      checkedOverlay:  '',
      /** True while a check of the current overlay waits out its delay or runs. */
      checkPending:    false,
      /** The failed check's message. */
      checkError:      '',
      checkTimer:      undefined as ReturnType<typeof setTimeout> | undefined,
      checkController: undefined as AbortController | undefined,
      /** True once Create or Cancel has sent `dialog/close`. */
      closing:         false,
      /**
       * Settles once the delete of a draft left by an earlier dialog has
       * finished or failed.  The main window deletes the draft after each
       * dialog closes, but a crash, a quit or a failed delete can leave one
       * behind.  So can a check whose write reaches rdd after that delete.
       */
      draftDeleted:    Promise.resolve(),
    };
  },

  computed: {
    newNamespaceValue(): string {
      return NEW_NAMESPACE;
    },
    createNamespace(): boolean {
      return this.namespace === NEW_NAMESPACE;
    },
    limits(): LimaVMTemplateLimits {
      return {
        templates: this.templates, hostCpus: this.hostCpus, hostMemoryGiB: this.hostMemoryGiB, supportsSizes: this.supportsSizes,
      };
    },
    formValues(): LimaVMTemplateOptions {
      const { template, cpus, memory, disk } = this;

      return this.supportsSizes ? { template, cpus, memory, disk } : { template };
    },
    /** The overlay that Create sends. */
    overlay(): string {
      if (this.mode === 'yaml') {
        return this.yamlText ?? '';
      }

      return limaVMTemplate(this.formValues, this.yamlText ?? '');
    },
    yamlSyntaxError(): string | undefined {
      return this.mode === 'yaml' ? limaVMTemplateSyntaxError(this.overlay) : undefined;
    },
    /** Why the form can't show the YAML, as the Form segment's tooltip; empty when it can. */
    formUnavailable(): string {
      if (this.mode !== 'yaml') {
        return '';
      }
      const read = limaVMTemplateValues(this.overlay, this.limits);

      if ('values' in read) {
        return '';
      }
      if (read.reason === 'syntax') {
        return this.t('virtualMachines.create.formUnavailable.syntax');
      }

      return this.t('virtualMachines.create.formUnavailable.value', read.reason);
    },
    /** In YAML mode, the library template that `base` names, else the form's. */
    shownTemplate(): string {
      if (this.mode === 'yaml') {
        const read = limaVMTemplateValues(this.overlay, { ...this.limits, supportsSizes: false });

        if ('values' in read && read.values.template) {
          return read.values.template;
        }
      }

      return this.template;
    },
    defaultName(): string {
      return defaultVMName(this.shownTemplate, this.existing);
    },
    /** True while the overlay can't be checked, because the YAML has a syntax error or the disk field shows an error. */
    checkBlocked(): boolean {
      return this.mode === 'yaml' ? !!this.yamlSyntaxError : !!this.errors.disk;
    },
    /** The YAML error or the failed check's message, shown above the checkbox. */
    templateError(): string {
      return this.yamlSyntaxError ?? this.checkError;
    },
    /** The name to check and send on Create.  `name` holds only what the user typed. */
    vmName(): string {
      return this.name || this.defaultName;
    },
    errors(): Record<Field, string | undefined> {
      return {
        newNamespace: this.createNamespace ? validateNewNamespace(this.newNamespace, this.namespaces) : undefined,
        name:         validateVMName(this.vmName, this.existing),
        // The disk field is hidden in YAML mode, which doesn't use it.
        disk:         this.supportsSizes && this.mode === 'form' ? validateDiskSize(this.disk) : undefined,
      };
    },
    isValid(): boolean {
      return !!this.template && Object.values(this.errors).every(error => !error);
    },
    canCreate(): boolean {
      return this.isValid && !this.yamlSyntaxError && !this.checkPending && this.checkedOverlay === this.overlay;
    },
  },

  watch: {
    overlay() {
      if (this.ready) {
        this.scheduleCheck();
      }
    },
  },

  mounted() {
    ipcRenderer.on('dialog/options', async(_event, options: VMCreateDialogOptions) => {
      const { curated, all } = options.templates;
      const defaults = options.defaults ?? {};

      this.templates = options.templates;
      this.existing = options.existing;
      this.namespaces = options.namespaces;
      this.hostCpus = options.hostCpus;
      this.hostMemoryGiB = options.hostMemoryGiB;
      this.otherVirtualMachines = options.otherVirtualMachines;
      this.supportsSizes = options.supportsSizes;
      this.namespace = [defaults.namespace, 'default', options.namespaces[0]]
        .find(namespace => namespace && options.namespaces.includes(namespace)) ?? NEW_NAMESPACE;
      this.name = defaults.name ?? this.name;
      this.template = defaults.template ?? (curated.includes('fedora') ? 'fedora' : curated[0] ?? all[0] ?? '');
      this.cpus = defaults.cpus ?? this.cpus;
      this.memory = defaults.memory ?? this.memory;
      this.disk = defaults.disk ?? this.disk;
      this.running = defaults.running ?? this.running;
      this.draftDeleted = this.deleteDraft();
      // Vue runs the overlay watcher on the next tick, not on each assignment.
      // Wait for it while `ready` is still false, so the watcher skips these
      // values and doesn't replace the opening check with a delayed one.
      await this.$nextTick();
      this.ready = true;
      // The opening template can fail the check too, for example a stock
      // template that leaves vmType unset when Lima's default VM type isn't
      // available on this host. Check it at once. CHECK_DELAY only waits for
      // the user to stop typing.
      //
      // Skip the check when there is no template, because it could only fail
      // on the empty `base`. `isValid` keeps Create disabled until the user
      // picks a template, and the pick changes the overlay, which schedules a
      // check.
      this.checkPending = !!this.template && !this.checkBlocked;
      if (this.checkPending) {
        this.runCheck();
      }
      ipcRenderer.send('dialog/ready');
    });

    ipcRenderer.send('dialog/mounted');
  },

  beforeUnmount() {
    ipcRenderer.removeAllListeners('dialog/options');
    this.stopCheck();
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
    showForm() {
      const read = limaVMTemplateValues(this.overlay, this.limits);

      if (!('values' in read)) {
        return;
      }
      const { template, cpus, memory, disk } = read.values;

      this.template = template ?? this.template;
      this.cpus = cpus ?? this.cpus;
      this.memory = memory ?? this.memory;
      this.disk = disk ?? this.disk;
      this.mode = 'form';
    },
    showYAML() {
      if (this.mode === 'yaml') {
        return;
      }
      // The editor is as tall as the Template field and the sizes together,
      // plus the gap between them, so the checkbox and buttons below don't move.
      // Without the sizes (WSL2), the editor's minimum height makes it taller
      // than the Template field, and the dialog grows.  The heights come from
      // getBoundingClientRect, because offsetHeight rounds each height to a
      // whole pixel.  The sizes can be a fraction of a pixel tall, and the
      // rounded sum would then move the checkbox and buttons.
      const template = (this.$refs.templateField as { $el?: HTMLElement } | undefined)?.$el;
      const sizes = this.$refs.sizes as HTMLElement | undefined;
      const gap = parseFloat(getComputedStyle(this.$el).rowGap) || 0;
      const height = (element?: HTMLElement) => element?.getBoundingClientRect().height ?? 0;

      this.editorHeight = height(template) + (sizes ? gap + height(sizes) : 0);
      // An invalid disk size stays out of the YAML.
      const values = this.errors.disk ? { ...this.formValues, disk: undefined } : this.formValues;

      this.yamlText = limaVMTemplate(values, this.yamlText ?? '');
      this.mode = 'yaml';
    },
    /** Check the overlay once it has stopped changing for CHECK_DELAY. */
    scheduleCheck() {
      this.stopCheck();
      // A failed check's message is about an overlay that has since changed.
      this.checkError = '';
      if (this.overlay === this.checkedOverlay) {
        // The overlay is back to the one that last passed.
        this.checkPending = false;

        return;
      }
      this.checkPending = !this.checkBlocked;
      if (this.checkPending) {
        this.checkTimer = setTimeout(() => this.runCheck(), CHECK_DELAY);
      }
    },
    /** Cancel the pending check or retry, and abort the running check. */
    stopCheck() {
      clearTimeout(this.checkTimer);
      this.checkTimer = undefined;
      this.checkController?.abort();
      this.checkController = undefined;
    },
    /**
     * Check the overlay.  When the check fails for a reason other than the
     * template, run it again after CHECK_RETRY_DELAY.  A failed check's
     * message stays until a check passes or the overlay changes.
     */
    async runCheck() {
      const controller = new AbortController();
      const { signal } = controller;
      const overlay = this.overlay;

      this.checkTimer = undefined;
      this.checkController = controller;
      try {
        await this.draftDeleted;
        await this.$store.dispatch('rdd/limaVMTemplateCheck', {
          overlay,
          namespace: this.createNamespace ? 'default' : this.namespace,
          signal,
        });
        if (!signal.aborted) {
          this.checkedOverlay = overlay;
          this.checkError = '';
        }
      } catch (error) {
        if (!signal.aborted) {
          this.checkError = templateCheckMessage(error);
          if (isTemporaryCheckError(error)) {
            this.checkTimer = setTimeout(() => this.runCheck(), CHECK_RETRY_DELAY);
          }
        }
      } finally {
        if (!signal.aborted) {
          // A waiting retry keeps the check pending.
          this.checkPending = this.checkTimer !== undefined;
          this.checkController = undefined;
        }
      }
    },
    async deleteDraft() {
      try {
        await this.$store.dispatch('rdd/limaVMTemplateDraftDelete');
      } catch (error) {
        console.error('Failed to delete the Create VM dialog\'s draft template:', error);
      }
    },
    /**
     * Stop checking and close the dialog, sending `result` when there is one.
     * The main window deletes the draft once the dialog has closed, which
     * also covers closing it with Escape or the title bar's close button.
     */
    close(result?: VMCreateDialogResult) {
      if (this.closing) {
        return;
      }
      this.closing = true;
      this.stopCheck();
      ipcRenderer.send('dialog/close', ...(result ? [result] : []));
    },
    create() {
      if (!this.canCreate) {
        return;
      }
      this.close({
        namespace:       this.createNamespace ? this.newNamespace : this.namespace,
        createNamespace: this.createNamespace,
        name:            this.vmName,
        overlay:         this.overlay,
        running:         this.running,
      });
    },
    cancel() {
      this.close();
    },
  },
});
</script>

<template>
  <div
    v-if="ready"
    class="vm-create-dialog"
  >
    <div
      class="btn-group mode"
      role="radiogroup"
      :aria-label="t('virtualMachines.create.editAs')"
    >
      <span
        v-tooltip="formUnavailable"
        class="mode-form"
      >
        <button
          data-testid="vm-create-mode-form"
          type="button"
          role="radio"
          class="btn btn-sm role-secondary"
          :class="{ active: mode === 'form' }"
          :aria-checked="mode === 'form'"
          :disabled="!!formUnavailable"
          @click="showForm"
        >
          {{ t('virtualMachines.create.form') }}
        </button>
      </span>
      <button
        data-testid="vm-create-mode-yaml"
        type="button"
        role="radio"
        class="btn btn-sm role-secondary"
        :class="{ active: mode === 'yaml' }"
        :aria-checked="mode === 'yaml'"
        @click="showYAML"
      >
        {{ t('virtualMachines.create.yaml') }}
      </button>
    </div>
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
    <rd-fieldset
      v-show="mode === 'form'"
      ref="templateField"
      :legend-text="t('virtualMachines.create.template')"
    >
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
    <div
      v-if="mode === 'yaml'"
      class="yaml-editor"
      :style="{ height: `${editorHeight}px` }"
    >
      <script-editor
        v-model="yamlText"
        data-testid="vm-create-yaml"
        language="yaml"
        :aria-label="t('virtualMachines.create.yamlEditor')"
      />
    </div>
    <div
      v-if="supportsSizes"
      v-show="mode === 'form'"
      ref="sizes"
      class="sizes"
    >
      <system-preferences
        data-testid="vm-create-sizes"
        :memory-in-g-b="memory"
        :number-c-p-us="cpus"
        :avail-memory-in-g-b="hostMemoryGiB"
        :avail-num-c-p-us="hostCpus"
        :reserved-memory-in-g-b="6"
        :reserved-num-c-p-us="1"
        :other-virtual-machines="otherVirtualMachines"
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
    </div>
    <div
      v-if="templateError"
      data-testid="vm-create-template-error"
      class="error template-error"
    >
      {{ templateError }}
    </div>
    <checkbox
      data-testid="vm-create-running"
      :value="running"
      :label="t('virtualMachines.create.running')"
      @update:value="running = $event"
    />
    <dialog-actions>
      <button
        data-testid="vm-create-create"
        class="btn role-primary"
        :disabled="!canCreate || closing"
        @click="create"
      >
        {{ t('virtualMachines.create.create') }}
      </button>
      <button
        data-testid="vm-create-cancel"
        class="btn role-secondary"
        :disabled="closing"
        @click="cancel"
      >
        {{ t('generic.cancel') }}
      </button>
    </dialog-actions>
  </div>
</template>

<style lang="scss" scoped>
  .vm-create-dialog {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    width: 32rem;
  }

  .mode {
    align-self: center;

    // The Form button is inside a span that shows its tooltip, because a
    // disabled button doesn't receive mouse events.  The button is then the
    // last child of that span, so the group's styles round its right corners.
    // Square them off again.
    .mode-form .btn {
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }
  }

  .sizes {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  // Tall enough for about ten lines of text.
  .yaml-editor {
    min-height: 13rem;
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

  // Unlike a field's error, this error is a row of the dialog, and the
  // dialog's row gap already sets it apart.  The webhook puts each invalid
  // field on a line of its own, so the error keeps the message's line breaks.
  .template-error {
    padding-top: 0;
    white-space: pre-line;
  }
</style>
