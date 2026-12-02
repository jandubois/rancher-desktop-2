<!--
  A compact list of resources beside a details page. Selecting an item emits
  its id; the page decides what switching means.
-->
<template>
  <nav
    :aria-label="heading"
    class="resource-switcher"
    data-testid="resource-switcher"
  >
    <div class="resource-switcher-heading">
      {{ heading }}
    </div>
    <ul class="resource-switcher-list">
      <template
        v-for="group in groups"
        :key="group.name"
      >
        <li
          v-if="showGroups"
          class="resource-switcher-group"
          data-testid="resource-switcher-group"
        >
          {{ group.name }}
        </li>
        <li
          v-for="item in group.items"
          :key="item.id"
        >
          <button
            :aria-current="item.id === activeId ? 'true' : undefined"
            :class="{ active: item.id === activeId }"
            class="resource-switcher-item role-list-item"
            data-testid="resource-switcher-item"
            :title="item.label"
            type="button"
            @click="emit('select', item.id)"
          >
            <span
              v-if="item.running !== undefined"
              aria-hidden="true"
              class="resource-switcher-dot"
              :class="{ running: item.running }"
            />
            <span class="resource-switcher-label">{{ item.label }}</span>
            <span
              v-if="item.shellSessionOpen"
              aria-hidden="true"
              class="resource-switcher-shell"
              data-testid="resource-switcher-shell"
            >
              <i class="icon icon-terminal" />
              <span class="resource-switcher-shell-dot" />
            </span>
          </button>
        </li>
      </template>
    </ul>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import type { ResourceSwitcherItem } from '@pkg/utils/resourceSwitcher';

defineOptions({ name: 'ResourceSwitcher' });

const { items, activeId, heading } = defineProps<{
  items:    ResourceSwitcherItem[];
  activeId: string;
  /** The text above the list, such as the number of items. */
  heading:  string;
}>();

const emit = defineEmits<{ select: [id: string] }>();

const byLabel = (a: ResourceSwitcherItem, b: ResourceSwitcherItem) => a.label.localeCompare(b.label);

const groups = computed(() => {
  const grouped = new Map<string, ResourceSwitcherItem[]>();

  for (const item of items) {
    const name = item.group ?? '';

    grouped.set(name, [...grouped.get(name) ?? [], item]);
  }

  return [...grouped.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, groupItems]) => ({ name, items: groupItems.sort(byLabel) }));
});

// With a single group, a header doesn't separate anything.
const showGroups = computed(() => groups.value.length > 1);
</script>

<style lang="scss" scoped>
.resource-switcher {
  width: 220px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--border);
}

.resource-switcher-heading,
.resource-switcher-group {
  font-size: 11px;
  text-transform: uppercase;
  color: var(--muted);
  padding: 0.5rem 0.75rem 0.25rem;
}

.resource-switcher-list {
  list-style: none;
  margin: 0;
  padding: 0 0.5rem 0 0;
  overflow-y: auto;
  flex: 1;
}

// The guard in rancher-desktop.scss draws a red outline around any button
// without a `role-*` class.  These buttons are list rows, so their role class
// undoes the global button rule's height, text color and centered text.  It
// also drops the margin set in _basic.scss, which leaves room for a focus
// outline around a button.  That margin would push a full-width row past its
// <li>, and a row draws its focus outline inside itself.
.role-list-item {
  min-height: 0;
  margin: 0;
  border: none;
  background: transparent;
  color: var(--body-text);
  line-height: normal;
  text-align: left;
}

// Native mode makes every button a 28px pill (_native-controls.scss).  A list
// row keeps classic mode's height and corner radius.
:root.native-controls .role-list-item {
  min-height: 0;
  line-height: normal;
  border-radius: var(--border-radius);
}

.resource-switcher-item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.25rem 0.75rem;
  font-size: 13px;
  cursor: pointer;

  &:hover {
    background: var(--sortable-table-hover-bg);
  }

  &.active {
    background: var(--nav-active);
  }

  &:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
  }
}

.resource-switcher-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1px solid var(--muted);
  flex-shrink: 0;

  &.running {
    border-color: var(--success);
    background: var(--success);
  }
}

.resource-switcher-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

// A dot on the shell icon's corner shows an open shell session, as on the
// shell button in a table row (ShellSessionButton.vue).
.resource-switcher-shell {
  position: relative;
  display: flex;
  flex-shrink: 0;
  margin-left: auto;
  color: var(--muted);

  .icon {
    font-size: 14px;
  }
}

// The icon's box starts above its glyph, so a dot at the box's corner would
// stick out above the label.  Lowered, it sits in the glyph's empty top-right
// corner, level with the top of the label's tallest letters.
.resource-switcher-shell-dot {
  position: absolute;
  top: 2px;
  right: -3px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--success);
}
</style>
