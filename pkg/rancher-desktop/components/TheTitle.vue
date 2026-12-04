<script lang="ts">
import { defineComponent, markRaw } from 'vue';
import { mapState } from 'vuex';

import { isInSection, sectionOf } from '@pkg/utils/sectionPages';

const componentCache: Record<string, any> = {};

async function loadComponent(componentName: string) {
  componentCache[componentName] ||= (await import(`@pkg/components/${ componentName }.vue`)).default;
  return markRaw(componentCache[componentName]);
}

export default defineComponent({
  name: 'the-title',
  data() {
    return {
      isChild:          false,
      dynamicComponent: null,
      leadingComponent: null,
    };
  },
  computed: {
    ...mapState<any, any>(
      'page',
      [
        'title',
        'titleKey',
        'titleArgs',
        'description',
        'descriptionKey',
        'action',
        'leading',
        'icon',
      ]),
    displayTitle(): string {
      return this.titleKey ? this.t(this.titleKey, this.titleArgs) : this.title;
    },
    displayDescription(): string {
      return this.descriptionKey ? this.t(this.descriptionKey) : this.description;
    },
  },
  watch: {
    $route: {
      immediate: true,
      handler(current) {
        this.isChild = current.path.lastIndexOf('/') > 0;
      },
    },
    action: {
      async handler(componentName) {
        if (componentName) {
          this.dynamicComponent = await loadComponent(componentName);
        }
      },
      immediate: true,
    },
    leading: {
      async handler(componentName) {
        this.leadingComponent = componentName ? await loadComponent(componentName) : null;
      },
      immediate: true,
    },
  },
  methods: {
    // A nav link can open a remembered details page straight from another
    // section, and Back would then return to that other section. So when the
    // previous page is in another section, or there is no previous page, Back
    // opens this section's list instead.
    routeBack() {
      const section = sectionOf(this.$route.path);
      const previous = this.$router.options.history.state.back;

      if (!section || (typeof previous === 'string' && isInSection(previous, section))) {
        this.$router.back();
      } else {
        this.$router.push(section);
      }
    },
  },
});
</script>

<template>
  <div class="title">
    <div class="title-top">
      <transition-group name="fade-group">
        <button
          v-if="isChild"
          key="back-btn"
          v-tooltip="t('titleBar.back')"
          :aria-label="t('titleBar.back')"
          data-test="back-btn"
          class="btn role-tool btn-sm btn-back fade-group-item"
          type="button"
          @click="routeBack"
        >
          <span
            class="icon icon-chevron-left"
          />
        </button>
        <div
          v-if="leading && leadingComponent"
          key="leading"
          class="leading fade-group-item"
        >
          <component :is="leadingComponent" />
        </div>
        <h1
          key="mainTitle"
          data-test="mainTitle"
          class="fade-group-item"
          :class="icon ? 'main-title-icon' : ''"
        >
          <span
            v-if="icon"
            key="mainTitleIcon"
            :class="icon"
          />
          {{ displayTitle }}
        </h1>
      </transition-group>
      <transition
        name="fade"
        appear
      >
        <div
          v-if="action"
          key="actions"
          class="actions fade-actions"
        >
          <component :is="dynamicComponent" />
        </div>
      </transition>
    </div>
    <hr>
    <div
      v-show="displayDescription"
      class="description"
    >
      {{ displayDescription }}
    </div>
  </div>
</template>

<style lang="scss" scoped>
  .title {
    padding: 20px 20px 0 20px;
  }

  // Everything left of the actions rests on the title's baseline.  Centered
  // on the title's line, an icon would end above the baseline and look
  // raised beside the text.
  .title-top{
    display: flex;
    align-items: baseline;
  }

  // The chevron keeps to the top of the button.  If it were centered, the
  // button would reach higher above the baseline than the title's line
  // does, and the title would move down when the button appears.  The
  // global .btn-sm min-height would make the button taller, with more of
  // its focus background below the chevron than above it.  The global
  // button margin leaves room for a focus outline, but this button shows
  // focus with a background instead.
  .btn-back {
    height: 27px;
    min-height: 0;
    margin: 0;
    align-items: flex-start;
    font-weight: bolder;

    // The icon font draws the chevron 0.1625em above the font's baseline, so
    // the chevron moves down that far to rest on the title's baseline.
    // At the button's own text size, the chevron would look small beside the
    // title, so it sets its own size.
    .icon {
      position: relative;
      top: 0.1625em;
      font-size: 1.5rem;
    }
  }

  // A button keeps focus after a click, and the global focus background
  // would then hide the hover fill.  So mouse focus doesn't get a
  // background, the tool-button fills come after that reset at the same
  // specificity and win, and only keyboard focus gets the focus background.
  .btn-back {
    &:focus {
      outline: none;
      box-shadow: none;
      background: transparent;
    }

    @include tool-button;

    &:focus-visible {
      background: var(--input-focus-bg);
    }
  }

  .fade-group-item {
    display: inherit;
    transition: all 0.25s ease-out;
  }

  .fade-actions {
    transition: opacity 0.25s ease-out;
  }

  .fade-group-item-enter-from, .fade-group-leave-to
  {
    opacity: 0;
  }

  .fade-group-leave-active, .fade-group-item-enter-active {
    position: absolute;
  }

  .fade-enter, .fade-leave-to {
    opacity: 0;
  }

  .fade-active {
    transition: all 0.25s ease-in;
  }

  .main-title-icon {
    display: flex;
    gap: 0.5rem;

    span {
      font-size: 30px;
      color: var(--primary);
    }
  }

  // A Create button with its label on the title's baseline would hang lower
  // than the title, so the actions keep to the top of the row.
  .actions {
    margin-left: auto;
    align-self: flex-start;
  }

  .leading {
    display: flex;
    align-items: center;
    margin-right: 0.5rem;
  }
</style>
