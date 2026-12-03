<template>
  <nav>
    <ul>
      <li
        v-for="item in items"
        :key="item.route"
        :item="item.route"
      >
        <RouterLink
          :class="{ 'rd-link-active': isRouteActive(item.route) }"
          :to="sectionLink(item.route, $route.path)"
        >
          {{ routeLabel(item.route) }}
          <badge-state
            v-if="item.error"
            color="bg-error"
            class="nav-badge"
            :label="item.error.toString()"
          />
          <i
            v-if="item.experimental"
            v-tooltip="{
              content: t('prefs.experimental'),
              placement: 'right',
            }"
            :class="`icon icon-flask`"
          />
        </RouterLink>
      </li>
    </ul>
    <hr v-if="extensionsWithUI.length || rancherManager">
    <div class="nav-extensions">
      <RouterLink
        v-for="extension in extensionsWithUI"
        :key="extension.id"
        :data-test="`extension-nav-${extension.metadata.ui['dashboard-tab'].title.toLowerCase()}`"
        :to="extensionRoute(extension)"
      >
        <nav-item :id="`extension:${extension.id}`">
          <template #before>
            <nav-icon-extension :extension-id="extension.id" />
          </template>
          {{ extension.metadata.ui['dashboard-tab'].title }}
        </nav-item>
      </RouterLink>
      <RouterLink
        v-if="rancherManager"
        data-testid="rancher-manager-nav"
        :class="{ 'rd-link-active': isRouteActive('/RancherManager') }"
        to="/RancherManager"
      >
        <nav-item id="rancher-manager">
          <template #before>
            <span class="rancher-icon" />
          </template>
          {{ t('rancherManager.title') }}
        </nav-item>
      </RouterLink>
    </div>
    <div class="nav-button-container">
      <dashboard-button
        v-if="preferences?.kubernetes?.enabled"
        data-testid="dashboard-button"
        class="nav-button"
        @open-dashboard="openDashboard"
      />
      <preferences-button
        v-if="Object.keys(preferences).length > 0"
        data-testid="preferences-button"
        class="nav-button"
        @open-preferences="openPreferences"
      />
    </div>
  </nav>
</template>

<script lang="ts">
import { PropType, defineComponent } from 'vue';
import { RouteRecordNormalized } from 'vue-router';

import NavIconExtension from './NavIconExtension.vue';
import NavItem from './NavItem.vue';

import BadgeState from '@pkg/components/BadgeState.vue';
import DashboardButton from '@pkg/components/DashboardOpen.vue';
import PreferencesButton from '@pkg/components/Preferences/ButtonOpen.vue';
import router from '@pkg/entry/router';
import { mapTypedGetters } from '@pkg/entry/store';
import type { ExtensionState } from '@pkg/store/extensions';
import { isInSection, sectionLink } from '@pkg/utils/sectionPages';
import { hexEncode } from '@pkg/utils/string-encode';

type ExtensionWithUI = ExtensionState & {
  metadata: { ui: { 'dashboard-tab': { title: string } } };
};

const routeLabelKeys = {
  '/General':         'general.navLabel',
  '/Containers':      'containers.title',
  '/Volumes':         'volumes.title',
  '/PortForwarding':  'portForwarding.title',
  '/Images':          'images.title',
  '/VirtualMachines': 'virtualMachines.title',
  '/Snapshots':       'snapshots.title',
  '/Troubleshooting': 'troubleshooting.title',
  '/Diagnostics':     'diagnostics.title',
  '/Extensions':      'marketplace.title',
} as const;

export default defineComponent({
  name:       'Nav',
  components: {
    BadgeState,
    NavItem,
    NavIconExtension,
    DashboardButton,
    PreferencesButton,
  },
  props: {
    items: {
      type:      Array as PropType<{ route: keyof typeof routeLabelKeys; error?: number; experimental?: boolean }[]>,
      required:  true,
      validator: (value: { route: string, error?: number }[]) => {
        const routes = router.getRoutes().reduce((paths: Record<string, RouteRecordNormalized>, route) => {
          paths[route.path] = route;

          return paths;
        }, {});

        return value && (value.length > 0) && value.every(({ route }) => {
          const result = route in routes;

          if (!result) {
            console.error(`<Nav> error: path ${ JSON.stringify(route) } not found in routes ${ JSON.stringify(Object.keys(routes)) }`);
          }

          return result;
        });
      },
    },
    extensions: {
      type:     Array as PropType<ExtensionState[]>,
      required: true,
    },
  },
  data() {
    return {
      // Generate a route (path) to route entry mapping, so that we can pick out
      // their names based on the paths given.
      routes: this.$router.getRoutes().reduce((paths: Record<string, RouteRecordNormalized>, route) => {
        paths[route.path] = route;

        return paths;
      }, {}),

    };
  },
  computed: {
    ...mapTypedGetters('preferences', ['preferences']),
    ...mapTypedGetters('rdd', ['rancherManager']),
    extensionsWithUI(): ExtensionWithUI[] {
      function hasUI(ext: ExtensionState): ext is ExtensionWithUI {
        return !!ext.metadata.ui?.['dashboard-tab']?.title;
      }

      return this.extensions.filter<ExtensionWithUI>(hasUI);
    },
  },
  methods: {
    sectionLink,
    routeLabel(route: keyof typeof routeLabelKeys): string {
      const key = routeLabelKeys[route];

      return key ? this.t(key) : this.routes[route]?.name as string ?? route;
    },
    extensionRoute({ id, metadata }: { id: string, metadata: any }) {
      const { ui: { 'dashboard-tab': { root, src } } } = metadata;

      return {
        name:   'rdx-root-src-id',
        params: {
          root,
          src,
          id: hexEncode(id),
        },
      };
    },
    isRouteActive(route: string): boolean {
      // It is needed e.g. for sub-route /images/add not matching /Images
      // Prevents the parent item "Extensions" to be shown as active if an extension child (e.g. Epinio, Logs Explorer,
      // ...) is selected.
      if (this.$route.name === 'rdx-root-src-id') {
        return false;
      }

      return isInSection(this.$route.path, route);
    },
    openPreferences(): void {
      this.$emit('open-preferences');
    },
    openDashboard(): void {
      this.$emit('open-dashboard');
    },
  },
});
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped lang="scss">
nav {
    background-color: var(--nav-bg);
    padding: 0;
    margin: 0;
    padding: 20px 0;
    display: flex;
    flex-direction: column;

    a {
      text-decoration: none;
    }

    .nav-extensions {
      overflow: auto;
      flex-grow: 1
    }
}

ul {
    margin: 0;
    padding: 0;
    list-style-type: none;

    li {
        padding: 0;

        a {
            display: flex;
            align-items: center;
            gap: 0.25rem;
            color: var(--body-text);
            text-decoration: none;
            font-size: 1.125rem;
            line-height: 1.75rem;
            padding: 0.5rem 0.75rem;
            outline: none;
        }

        // Solid highlight by default; pre-release builds override --nav-active-bg
        // (see BODY.prerelease in _prerelease.scss).
        a:is(.router-link-active, .rd-link-active) {
            background: var(--nav-active-bg, var(--nav-active));
        }
    }
}

a {
  &:hover {
    text-decoration: none;
  }

  // Paint only NavItem's row. A div inside the row, such as the cell around
  // an extension's icon, would otherwise get its own copy of the background,
  // and on pre-release builds that copy draws a second striped ring around
  // the icon.
  &:is(.router-link-active, .rd-link-active) :deep(.nav-item) {
    background: var(--nav-active-bg, var(--nav-active));
  }
}

// rancher.svg fills the cow head in white, which would vanish on the light
// theme. So the icon uses the SVG only for its shape, as a mask over a
// Rancher blue background.
.rancher-icon {
  width: 100%;
  max-width: 1.5rem;
  aspect-ratio: 89.64 / 80.55;
  background-color: #2453FF;
  mask: url('@pkg/assets/images/rancher.svg') center / contain no-repeat;
}

.nav-badge {
  line-height: initial;
  letter-spacing: initial;
  font-size: 0.75rem;
}

.nav-button-container {
  display: flex;
  flex-direction: column;
  justify-content: center;

  .nav-button {
    flex: 1;
    margin: 5px 10px 0px 10px;
    justify-content: center;
  }
}

</style>
