<!--
  -- SPDX-License-Identifier: Apache-2.0
  -- SPDX-FileCopyrightText: SUSE LLC
  -- SPDX-FileCopyrightText: The Rancher Desktop Authors
  -->

<script lang="ts">
import { defineComponent, PropType } from 'vue';

/**
 * A list of form rows, each drawn by the `row` slot, with a remove button per
 * row and an "Add" link below.  The parent owns the rows and adds or removes
 * them on the `add` and `remove` events.  Each row needs a unique `id`, which
 * the list uses as the row's Vue key.
 */
export default defineComponent({
  name:  'row-list',
  props: {
    rows: {
      type:     Array as PropType<{ id: number }[]>,
      required: true,
    },
    addLabel: {
      type:     String,
      required: true,
    },
    /** The accessible name of each row's remove button. */
    removeLabel: {
      type:     String,
      required: true,
    },
  },
  emits: ['add', 'remove'],
});
</script>

<template>
  <div class="row-list">
    <div
      v-for="(row, index) in rows"
      :key="row.id"
      class="row"
    >
      <div class="row-fields">
        <slot
          name="row"
          :row="row"
          :index="index"
        />
      </div>
      <button
        data-testid="row-list-remove"
        class="btn btn-sm role-tertiary btn-icon remove"
        :aria-label="removeLabel"
        @click="$emit('remove', index)"
      >
        <span class="icon icon-x" />
      </button>
    </div>
    <a
      data-testid="row-list-add"
      href="#"
      class="add"
      @click.prevent="$emit('add')"
    >
      <span class="icon icon-plus icon-sm" />
      {{ addLabel }}
    </a>
  </div>
</template>

<style lang="scss" scoped>
  .row-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .row {
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    gap: 0.5rem;

    // The global `.row` clearfix adds these pseudo-elements.  A flex container
    // lays them out as empty items, and the gaps next to them push the row's
    // fields and remove button inward, out of line with the form's other
    // inputs.
    &::before, &::after {
      display: none;
    }
  }

  .remove {
    flex: none;
    // As tall as an input (font-size 100%, line-height 1.15, 10px padding,
    // and a border), so that it lines up with the row's first line.
    display: inline-flex;
    align-items: center;
    min-height: 0;
    height: calc(1.15em + 20px + 2 * var(--border-width));
    line-height: 1;
  }

  .add {
    align-self: flex-start;
  }

  .row-fields {
    flex: 1;
    min-width: 0;
  }
</style>
