<template>
  <div class="rancher-manager">
    <banner
      v-if="actionError"
      color="error"
      data-testid="action-error"
      closable
      @close="actionError = ''"
    >
      {{ actionError }}
    </banner>

    <loading-indicator v-if="pageState === 'loading'" />

    <template v-else>
      <div
        v-if="heading"
        class="phase-heading"
      >
        <h3>{{ heading }}</h3>
        <badge-state
          v-if="badge"
          data-testid="ready-badge"
          :color="badge.color"
          :label="badge.label"
        />
      </div>

      <banner
        v-if="kubernetesState === 'off'"
        color="info"
        data-testid="kubernetes-unavailable"
      >
        <div class="kubernetes-off">
          <p>{{ kubernetesOffMessage }}</p>
          <button
            class="btn role-secondary"
            data-testid="open-preferences"
            @click="openPreferences"
          >
            {{ t('rancherManager.openPreferences') }}
          </button>
        </div>
      </banner>
      <loading-indicator
        v-else-if="kubernetesState === 'starting'"
        data-testid="kubernetes-unavailable"
      >
        {{ t('rancherManager.kubernetes.waiting') }}
      </loading-indicator>

      <template v-if="pageState === 'installedElsewhere'">
        <banner
          color="info"
          data-testid="installed-elsewhere"
        >
          <p>{{ t('rancherManager.installedElsewhere') }}</p>
        </banner>
        <button
          v-if="spec.installed"
          class="btn role-secondary"
          data-testid="cancel-install"
          :disabled="kubernetesBlocked"
          @click="cancelInstall"
        >
          {{ t('rancherManager.refused.cancel') }}
        </button>
      </template>

      <template v-else-if="pageState === 'installRefused'">
        <banner
          color="error"
          data-testid="install-refused"
        >
          {{ status.message }}
        </banner>
        <p>{{ t('rancherManager.refused.pending', specRelease) }}</p>
        <button
          class="btn role-secondary"
          data-testid="cancel-install"
          :disabled="kubernetesBlocked"
          @click="cancelInstall"
        >
          {{ t('rancherManager.refused.cancel') }}
        </button>
      </template>

      <template v-else-if="pageState === 'notInstalled'">
        <banner
          v-if="certManagerKeptFor.length"
          color="info"
          data-testid="cert-manager-kept"
        >
          <p>{{ t('rancherManager.install.certManagerKept') }}</p>
          <ul>
            <li
              v-for="name in certManagerKeptFor"
              :key="name"
            >
              {{ name }}
            </li>
          </ul>
        </banner>
        <banner
          v-if="!versions.length && status.message"
          color="error"
          data-testid="releases-error"
        >
          {{ status.message }}
        </banner>
        <loading-indicator v-else-if="!versions.length">
          {{ t('rancherManager.install.loadingReleases') }}
        </loading-indicator>
        <form
          v-else
          class="install-form"
          data-testid="install-form"
          @submit.prevent="install"
        >
          <p v-if="kubernetesVersionKnown">
            {{ t('rancherManager.install.intro', { kubernetesVersion: status.kubernetesVersion }) }}
          </p>
          <p v-else>
            {{ t('rancherManager.install.introNoVersion') }}
          </p>
          <radio-group
            name="edition"
            :label="t('rancherManager.install.edition')"
            :value="edition"
            :options="editionOptions"
            :row="true"
            :disabled="kubernetesBlocked"
            @update:value="edition = $event"
          />
          <div
            v-if="compatibleVersions.length"
            class="version-row"
          >
            <label for="rancher-manager-version">{{ t('rancherManager.install.version') }}</label>
            <select
              id="rancher-manager-version"
              :value="selectedVersion"
              data-testid="version-select"
              :disabled="kubernetesBlocked"
              @change="version = ($event.target as HTMLSelectElement).value"
            >
              <option
                v-for="item in compatibleVersions"
                :key="item"
                :value="item"
              >
                {{ item }}
              </option>
            </select>
            <span class="text-muted">
              {{ t('rancherManager.install.versionHint', { kubernetesVersion: kubernetesMinor }) }}
            </span>
          </div>
          <template v-else-if="kubernetesVersionKnown || !newestRelease">
            <banner
              color="warning"
              data-testid="no-compatible-version"
            >
              <template v-if="newestRelease">
                <p>
                  {{ t('rancherManager.install.noCompatible', {
                    ...releaseArgs(edition, newestRelease.version),
                    kubernetesVersion: status.kubernetesVersion,
                  }) }}
                </p>
                <p v-if="suggestedKubernetesVersion">
                  {{ t('rancherManager.install.chooseKubernetes', { suggestedVersion: suggestedKubernetesVersion }) }}
                </p>
                <p v-else-if="k3sVersions">
                  {{ t('rancherManager.install.noKubernetes') }}
                </p>
              </template>
              <p v-else>
                {{ t('rancherManager.install.noReleases') }}
              </p>
            </banner>
            <!-- While Kubernetes is off, the notice at the top of the page already offers Preferences. -->
            <button
              v-if="suggestedKubernetesVersion && kubernetesState !== 'off'"
              type="button"
              class="btn role-secondary"
              data-testid="open-preferences"
              @click="openPreferences"
            >
              {{ t('rancherManager.openPreferences') }}
            </button>
          </template>
          <div>
            <button
              type="submit"
              class="btn role-primary"
              data-testid="install"
              :disabled="!selectedVersion || kubernetesBlocked"
            >
              {{ t('rancherManager.install.button') }}
            </button>
          </div>
        </form>
      </template>

      <template v-else-if="pageState === 'starting' || pageState === 'installing'">
        <banner
          v-if="status.message"
          color="error"
          data-testid="install-error"
        >
          {{ status.message }}
        </banner>
        <ul
          class="checklist"
          data-testid="install-steps"
        >
          <li
            v-for="item in installSteps"
            :key="item.step"
            :data-step="item.step"
            :data-state="item.state"
          >
            <i
              class="icon"
              :class="stepIcon(item.state)"
            />
            {{ item.label }}
          </li>
        </ul>
        <p v-if="status.url">
          {{ status.url }}
        </p>
      </template>

      <template v-else-if="pageState === 'installed'">
        <banner
          v-if="hostAddressChanged"
          color="warning"
          data-testid="host-address-changed"
        >
          {{ t('rancherManager.installed.hostAddressChanged', {
            oldAddress: status.hostAddress,
            newAddress: status.currentHostAddress,
          }) }}
        </banner>
        <div
          v-if="status.url"
          class="url-row"
        >
          <span data-testid="url">{{ status.url }}</span>
          <button
            class="btn role-secondary"
            data-testid="open-in-browser"
            :disabled="kubernetesBlocked"
            @click="openInBrowser"
          >
            {{ t('rancherManager.installed.openInBrowser') }}
          </button>
        </div>
        <div
          v-if="status.bootstrapPassword"
          class="first-login"
          data-testid="first-login"
        >
          <span>{{ t('rancherManager.installed.firstLogin') }}</span>
          <code>admin / ••••••••••</code>
          <button
            v-tooltip="t('rancherManager.installed.copyPassword')"
            class="btn btn-sm role-tertiary"
            data-testid="copy-password"
            :aria-label="t('rancherManager.installed.copyPassword')"
            :disabled="kubernetesBlocked"
            @click="copyPassword"
          >
            <i class="icon icon-copy" />
          </button>
          <span class="text-muted">{{ t('rancherManager.installed.firstLoginHint') }}</span>
        </div>
        <h4>{{ t('rancherManager.installed.managedClusters') }}</h4>
        <ul
          v-if="managedClusters.length"
          data-testid="managed-clusters"
        >
          <li
            v-for="cluster in managedClusters"
            :key="cluster.name"
          >
            {{ clusterLabel(cluster) }}
          </li>
        </ul>
        <p v-else>
          {{ t('rancherManager.installed.noManagedClusters') }}
        </p>
        <button
          class="btn role-secondary"
          data-testid="uninstall"
          :disabled="kubernetesBlocked"
          @click="uninstall"
        >
          {{ t('rancherManager.installed.uninstall') }}
        </button>
      </template>

      <template v-else-if="pageState === 'uninstalling'">
        <banner
          v-if="status.message"
          color="error"
          data-testid="uninstall-error"
        >
          {{ status.message }}
        </banner>
        <ul
          class="checklist"
          data-testid="uninstall-steps"
        >
          <li
            v-for="item in uninstallSteps"
            :key="item.step"
            :data-step="item.step"
            :data-state="item.state"
          >
            <i
              class="icon"
              :class="stepIcon(item.state)"
            />
            {{ item.label }}
          </li>
        </ul>
      </template>
    </template>
  </div>
</template>

<script lang="ts">
import { clipboard, shell } from 'electron';
import semver from 'semver';
import { defineComponent } from 'vue';

import BadgeState from '@pkg/components/BadgeState.vue';
import Banner from '@pkg/components/Banner.vue';
import LoadingIndicator from '@pkg/components/LoadingIndicator.vue';
import RadioGroup from '@pkg/components/form/RadioGroup.vue';
import { mapTypedActions, mapTypedGetters } from '@pkg/entry/store';
import { showDeleteConfirmation } from '@pkg/utils/deleteConfirmation';
import { ipcRenderer } from '@pkg/utils/ipcRenderer';
import { IoRancherdesktopAppV1alpha1RancherManagerSpecEditionEnum as Edition } from '@rdd-client';

import type {
  IoRancherdesktopAppV1alpha1RancherManagerSpec as RancherManagerSpec,
  IoRancherdesktopAppV1alpha1RancherManagerStatus as RancherManagerStatus,
  IoRancherdesktopAppV1alpha1RancherManagerStatusManagedClustersInner as ManagedCluster,
  IoRancherdesktopAppV1alpha1RancherManagerStatusVersionsInner as RancherManagerVersion,
} from '@rdd-client';

type StepState = 'done' | 'current' | 'paused' | 'pending';

type PageState =
  'loading' | 'installedElsewhere' | 'installRefused' |
  'starting' | 'notInstalled' | 'installing' | 'installed' | 'uninstalling';

const installSteps = ['CertManager', 'Rancher', 'WaitForRancher'];
const uninstallSteps = ['DeleteClusters', 'RemoveRancher', 'CleanUp', 'RemoveCertManager'];

const semverOptions = { includePrerelease: true };

export default defineComponent({
  name:       'rancher-manager',
  components: {
    BadgeState, Banner, LoadingIndicator, RadioGroup,
  },
  data() {
    return {
      edition:     Edition.Community,
      version:     '',
      actionError: '',
    };
  },
  computed: {
    ...mapTypedGetters('rdd', ['app', 'rancherManager']),
    ...mapTypedGetters('kubernetes', ['k3sVersions']),
    spec(): RancherManagerSpec {
      return this.rancherManager?.spec ?? {};
    },
    status(): RancherManagerStatus {
      return this.rancherManager?.status ?? {};
    },
    phase(): string | undefined {
      return this.status.phase;
    },
    pageState(): PageState {
      const app = this.app;

      if (!this.rancherManager || !app) {
        return 'loading';
      }
      switch (this.phase) {
      case 'Installing':
        return 'installing';
      case 'Installed':
        return 'installed';
      case 'Uninstalling':
        return 'uninstalling';
      case 'NotInstalled':
        if (this.condition('InstalledElsewhere')) {
          return 'installedElsewhere';
        }
        if (this.spec.installed) {
          return this.status.message ? 'installRefused' : 'starting';
        }
        return 'notInstalled';
      }

      return 'loading';
    },
    kubernetesState(): 'off' | 'starting' | 'ready' {
      if (!this.app?.spec?.kubernetes?.enabled) {
        return 'off';
      }
      if (!this.appCondition('Running') || !this.appCondition('KubernetesReady')) {
        return 'starting';
      }
      return 'ready';
    },
    kubernetesBlocked(): boolean {
      return this.kubernetesState !== 'ready';
    },
    kubernetesOffMessage(): string {
      if (this.phase === 'Installed') {
        return this.t('rancherManager.kubernetes.offWhileInstalled');
      }
      if (this.phase === 'Uninstalling') {
        return this.t('rancherManager.kubernetes.offDuringUninstall');
      }
      if (this.phase === 'Installing' || this.pageState === 'starting') {
        return this.t('rancherManager.kubernetes.offDuringInstall');
      }
      return this.t('rancherManager.kubernetes.offBeforeInstall');
    },
    heading(): string | undefined {
      switch (this.pageState) {
      case 'starting':
      case 'installing':
        return this.t('rancherManager.progress.installing', this.specRelease);
      case 'installed':
        return this.t('rancherManager.release', this.specRelease);
      case 'uninstalling':
        return this.t('rancherManager.progress.uninstalling');
      }
      return undefined;
    },
    /**
     * rdd moves an install or uninstall forward, and updates Rancher
     * Manager's Ready condition, only while the App's Running and
     * KubernetesReady conditions are both True. So while Kubernetes is off or
     * starting, the badge shows the state of Kubernetes instead of Ready's
     * last value.
     */
    badge(): { label: string, color: string } | undefined {
      if (!this.heading) {
        return undefined;
      }
      switch (this.kubernetesState) {
      case 'starting':
        return { label: this.t('rancherManager.badge.starting'), color: 'bg-info' };
      case 'off':
        return this.pageState === 'installed'
          ? { label: this.t('rancherManager.badge.stopped'), color: 'bg-darker' }
          : { label: this.t('rancherManager.badge.paused'), color: 'bg-darker' };
      }
      if (this.pageState !== 'installed') {
        return undefined;
      }
      return this.isReady
        ? { label: this.t('rancherManager.badge.ready'), color: 'bg-success' }
        : { label: this.t('rancherManager.badge.notReady'), color: 'bg-warning' };
    },
    specRelease(): Record<string, string> {
      return this.releaseArgs(this.spec.edition, this.spec.version);
    },
    editionOptions(): { label: string, value: Edition }[] {
      return Object.values(Edition).map(value => ({
        label: this.t(`rancherManager.edition.${ value }`),
        value,
      }));
    },
    versions(): RancherManagerVersion[] {
      return this.status.versions ?? [];
    },
    /** The chosen edition's releases, newest first. */
    editionVersions(): RancherManagerVersion[] {
      return this.versions
        // The status and the spec each have their own edition enum.
        .filter(item => String(item.edition) === this.edition)
        .sort((a, b) => semver.rcompare(a.version, b.version));
    },
    compatibleVersions(): string[] {
      return this.editionVersions.filter(item => item.compatible).map(item => item.version);
    },
    selectedVersion(): string | undefined {
      return this.compatibleVersions.includes(this.version) ? this.version : this.compatibleVersions[0];
    },
    newestRelease(): RancherManagerVersion | undefined {
      return this.editionVersions[0];
    },
    /**
     * The newest Kubernetes version in Preferences that the chosen edition's
     * newest release supports.
     */
    suggestedKubernetesVersion(): string | undefined {
      const constraint = this.newestRelease?.kubeVersion;

      if (!constraint) {
        return undefined;
      }

      return Object.keys(this.k3sVersions ?? {})
        .filter(version => semver.valid(version) && semver.satisfies(version, constraint, semverOptions))
        .sort(semver.rcompare)[0];
    },
    /**
     * rdd copies the App's Kubernetes version into status.kubernetesVersion.
     * The App's defaulter picks that version only when Kubernetes is enabled,
     * so it stays empty until Kubernetes is first enabled. Without a version,
     * rdd marks every release as incompatible, and the version list is empty.
     * The warning about an incompatible release would then name an empty
     * Kubernetes version, so the template leaves that warning out, and leaves
     * the version out of the introduction too. But it still shows the warning
     * that the chosen edition doesn't have any releases, because that one
     * doesn't name a version.
     */
    kubernetesVersionKnown(): boolean {
      return !!this.status.kubernetesVersion;
    },
    kubernetesMinor(): string {
      const version = semver.parse(this.status.kubernetesVersion);

      return version ? `${ version.major }.${ version.minor }` : this.status.kubernetesVersion ?? '';
    },
    certManagerKeptFor(): string[] {
      return this.status.certManager?.keptFor ?? [];
    },
    managedClusters(): ManagedCluster[] {
      return this.status.managedClusters ?? [];
    },
    isReady(): boolean {
      return this.condition('Ready');
    },
    hostAddressChanged(): boolean {
      return this.condition('HostAddressChanged');
    },
    /**
     * The URL that "Open in Browser" opens. Until the first login, it includes
     * the bootstrap password, so the dashboard logs in without the user typing it.
     */
    browserURL(): string | undefined {
      const { url, bootstrapPassword } = this.status;

      if (!url || !bootstrapPassword) {
        return url;
      }

      return `${ url }/dashboard/?setup=${ encodeURIComponent(bootstrapPassword) }`;
    },
    installSteps(): { step: string, state: StepState, label: string }[] {
      // Before rdd starts the install, the first step is the one about to run.
      const step = this.pageState === 'starting' ? installSteps[0] : this.status.step;
      const labels: Record<string, string> = {
        CertManager: this.status.certManager?.source === 'preexisting'
          ? this.t('rancherManager.step.certManagerPreexisting')
          : this.t('rancherManager.step.certManager'),
        Rancher:        this.t('rancherManager.step.rancher', { version: this.spec.version ?? '' }),
        WaitForRancher: this.t('rancherManager.step.waitForRancher'),
      };

      return this.checklist(installSteps, step, labels);
    },
    uninstallSteps(): { step: string, state: StepState, label: string }[] {
      const certManager = this.status.certManager ?? {};
      let removeCertManager = this.t('rancherManager.step.removeCertManager');

      if (certManager.keptFor?.length) {
        removeCertManager = this.t('rancherManager.step.keepCertManager', { objects: certManager.keptFor.join(', ') });
      } else if (certManager.source === 'preexisting') {
        removeCertManager = this.t('rancherManager.step.keepPreexistingCertManager');
      }
      const labels: Record<string, string> = {
        DeleteClusters: this.managedClusters.length
          ? this.t('rancherManager.step.deleteClustersNamed', {
            clusters: this.managedClusters.map(cluster => this.clusterLabel(cluster)).join(', '),
          })
          : this.t('rancherManager.step.deleteClusters'),
        RemoveRancher:     this.t('rancherManager.step.removeRancher'),
        CleanUp:           this.t('rancherManager.step.cleanUp'),
        RemoveCertManager: removeCertManager,
      };

      return this.checklist(uninstallSteps, this.status.step, labels);
    },
  },
  beforeMount() {
    this.watchResources(['configMaps']).catch(error => console.error(error));
  },
  mounted() {
    this.setHeader({ titleKey: 'rancherManager.title' });
  },
  beforeUnmount() {
    this.unwatchResources(['configMaps']).catch(error => console.error(error));
  },
  methods: {
    ...mapTypedActions('page', ['setHeader']),
    ...mapTypedActions('rdd', ['patchRancherManagerSpec']),
    ...mapTypedActions('kubernetes', ['watchResources', 'unwatchResources']),
    appCondition(type: string): boolean {
      return !!this.app?.status?.conditions?.some(item => item.type === type && item.status === 'True');
    },
    condition(type: string): boolean {
      return !!this.status.conditions?.some(item => item.type === type && item.status === 'True');
    },
    releaseArgs(edition: string | undefined, version: string | undefined): Record<string, string> {
      return {
        version: version ?? '',
        edition: edition ? this.t(`rancherManager.edition.${ edition }`) : '',
      };
    },
    clusterLabel(cluster: ManagedCluster): string {
      return this.t('rancherManager.clusterNodes', { name: cluster.name, count: cluster.nodeVMs?.length ?? 0 });
    },
    checklist(steps: string[], current: string | undefined, labels: Record<string, string>): { step: string, state: StepState, label: string }[] {
      const currentIndex = steps.indexOf(current ?? '');
      // rdd doesn't run the current step until Kubernetes is ready.
      const currentState = this.kubernetesBlocked ? 'paused' : 'current';

      return steps.map((step, index) => ({
        step,
        label: labels[step],
        state: index < currentIndex ? 'done' : index === currentIndex ? currentState : 'pending',
      }));
    },
    stepIcon(state: StepState): string {
      return {
        done:    'icon-checkmark',
        current: 'icon-spinner icon-spin',
        paused:  'icon-pause',
        pending: 'icon-dot-open',
      }[state];
    },
    openPreferences() {
      ipcRenderer.send('preferences-open');
    },
    openInBrowser() {
      if (this.browserURL) {
        shell.openExternal(this.browserURL);
      }
    },
    copyPassword() {
      clipboard.writeText(this.status.bootstrapPassword ?? '');
    },
    async patchSpec(spec: RancherManagerSpec) {
      this.actionError = '';
      try {
        await this.patchRancherManagerSpec(spec);
      } catch (error) {
        console.error(error);
        this.actionError = `${ (error as Error)?.message ?? error }`;
      }
    },
    async install() {
      if (this.selectedVersion) {
        await this.patchSpec({ installed: true, edition: this.edition, version: this.selectedVersion });
      }
    },
    async cancelInstall() {
      await this.patchSpec({ installed: false });
    },
    async confirmUninstall(): Promise<boolean> {
      const clusters = this.managedClusters;
      const detail = clusters.length
        ? this.t('rancherManager.confirmUninstall.detail', {
          clusterCount: clusters.length,
          clusters:     clusters.map(cluster => cluster.name).join(', '),
          vmCount:      clusters.reduce((sum, cluster) => sum + (cluster.nodeVMs?.length ?? 0), 0),
        })
        : this.t('rancherManager.confirmUninstall.detailNoClusters');

      return await showDeleteConfirmation({
        title:   this.t('rancherManager.confirmUninstall.title'),
        message: this.t('rancherManager.confirmUninstall.message'),
        confirm: this.t('rancherManager.confirmUninstall.confirm'),
        cancel:  this.t('generic.cancel'),
        names:   [detail],
      });
    },
    async uninstall() {
      if (await this.confirmUninstall()) {
        await this.patchSpec({ installed: false });
      }
    },
  },
});
</script>

<style lang="scss" scoped>
.rancher-manager {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1rem;

  .banner {
    align-self: stretch;
    margin: 0;
    // Keep a banner's text from ending on a single word at any window width.
    text-wrap: pretty;

    // Banner lays out its content in a row, which suits a sentence with a
    // link in it. But some banners on this page hold several paragraphs or
    // a list, and in a row those would sit side by side, so stack them.
    :deep(.banner__content) {
      flex-direction: column;
    }
  }

  p, ul {
    margin: 0;
  }
}

.install-form {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1rem;
}

.version-row, .url-row, .first-login, .phase-heading {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.version-row select {
  // The global rule in _form.scss sets every select's width to 100%. The
  // form doesn't stretch this row, so the row shrinks to fit its content,
  // and a full-width select there squeezes the hint beside it into a
  // narrow column.
  width: auto;
}

.phase-heading h3 {
  margin: 0;
}

.kubernetes-off {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.checklist {
  list-style: none;
  padding: 0;
  margin: 0;

  li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    line-height: 2rem;
  }

  li[data-state="pending"] {
    color: var(--muted);
  }
}
</style>
