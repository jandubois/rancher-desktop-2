<!--
  -- SPDX-License-Identifier: Apache-2.0
  -- SPDX-FileCopyrightText: SUSE LLC
  -- SPDX-FileCopyrightText: The Rancher Desktop Authors
  -->

<!--
  The search box in a details page's tab row, shown with the Logs tab. It
  searches the given LogViewer, and the `/` key focuses it from anywhere in
  the window.
-->
<template>
  <li
    class="search-widget"
    data-testid="search-widget"
  >
    <input
      ref="searchInput"
      v-model="searchTerm"
      :aria-label="t('logViewer.search.ariaLabel')"
      class="search-input"
      data-testid="search-input"
      :placeholder="t('logViewer.search.placeholder')"
      type="search"
      @input="onSearchInput"
      @keydown="handleSearchKeydown"
    >
    <button
      :disabled="!searchTerm"
      :aria-label="t('logViewer.search.previousMatch')"
      class="search-btn btn role-tertiary"
      data-testid="search-prev-btn"
      :title="t('logViewer.search.previousMatch')"
      @click="searchPrevious"
    >
      <i
        aria-hidden="true"
        class="icon icon-chevron-up"
      />
    </button>
    <button
      :disabled="!searchTerm"
      :aria-label="t('logViewer.search.nextMatch')"
      class="search-btn btn role-tertiary"
      data-testid="search-next-btn"
      :title="t('logViewer.search.nextMatch')"
      @click="searchNext"
    >
      <i
        aria-hidden="true"
        class="icon icon-chevron-down"
      />
    </button>
    <button
      :disabled="!searchTerm"
      :aria-label="t('logViewer.search.clearSearch')"
      class="search-btn btn role-tertiary"
      data-testid="search-clear-btn"
      :title="t('logViewer.search.clearSearch')"
      @click="clearSearch"
    >
      <i
        aria-hidden="true"
        class="icon icon-x"
      />
    </button>
  </li>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useStore } from 'vuex';

import type LogViewer from '@pkg/components/LogViewer.vue';

defineOptions({ name: 'LogSearch' });

const { viewer } = defineProps<{
  /** The log viewer to search; null until it mounts. */
  viewer: InstanceType<typeof LogViewer> | null;
}>();

const store = useStore();
const t = (key: string, args?: Record<string, unknown>) => store.getters['i18n/t'](key, args);

const searchInput = ref<HTMLInputElement | null>(null);
// The search box is part of the page's tab row, which remounts for each
// resource, so a term never carries over to another resource's logs.
const searchTerm = ref('');

const onSearchInput = () => {
  viewer?.performSearch(searchTerm.value);
};

const searchNext = () => {
  viewer?.searchNext(searchTerm.value);
};

const searchPrevious = () => {
  viewer?.searchPrevious(searchTerm.value);
};

const clearSearch = () => {
  searchTerm.value = '';
  viewer?.clearSearch();
  nextTick(() => {
    searchInput.value?.focus();
  });
};

const handleSearchKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Enter') {
    if (event.shiftKey) {
      searchPrevious();
    } else {
      searchNext();
    }
    event.preventDefault();
  } else if (event.key === 'Escape') {
    clearSearch();
    event.preventDefault();
  }
};

const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (event.key === '/') {
    // Don't trigger if search input is already focused
    if (!searchInput.value?.contains(document.activeElement)) {
      event.preventDefault();
      searchInput.value?.focus();
      searchInput.value?.select();
    }
  }
};

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
});
</script>

<style lang="scss" scoped>
.search-widget {
  margin-left: auto;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.25rem 0.5rem;
  flex-shrink: 0;
}

.search-input {
  border: 1px solid var(--border);
  border-radius: var(--border-radius);
  background: var(--input-bg);
  color: var(--body-text);
  font-size: 13px;
  padding: 0 0.75rem;
  min-width: 200px;
  height: 32px;
  transition: border-color 0.2s ease;

  &::placeholder {
    color: var(--muted);
  }

  &:focus {
    border-color: var(--primary);
    outline: none;
  }
}

.search-btn {
  background: transparent;
  border: 1px solid var(--border);
  border-radius: var(--border-radius);
  padding: 0;
  cursor: pointer;
  color: var(--body-text);
  transition: all 0.2s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  min-height: 32px;

  &:hover:not(:disabled) {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  &:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }

  &:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
  }

  .icon {
    font-size: 12px;
  }
}
</style>
