<script setup>
import { computed, onMounted, onUnmounted } from 'vue';
import { ElMessage } from 'element-plus';
import { installShellBridge } from '@mg/shell';
import { AppShell } from '@mg/shell/components';
import { state, bootstrap, loadAdminData } from './store.js';
import WorkspaceView from './views/WorkspaceView.vue';
import ModelsView from './views/ModelsView.vue';
import UsageView from './views/UsageView.vue';
import UpstreamsView from './views/UpstreamsView.vue';
import UsersView from './views/UsersView.vue';

const TABS = [
  { key: 'workspace', label: '我的工作台', view: WorkspaceView, adminOnly: false },
  { key: 'models', label: '模型与单价', view: ModelsView, adminOnly: false },
  { key: 'usage', label: '用量明细', view: UsageView, adminOnly: false },
  { key: 'admin-upstreams', label: '模型管理', view: UpstreamsView, adminOnly: true },
  { key: 'admin-users', label: '用户管理', view: UsersView, adminOnly: true },
];

const currentView = computed(() => {
  const found = TABS.find((t) => t.key === state.tab);
  return found ? found.view : WorkspaceView;
});

let disposeBridge = () => {};

onMounted(async () => {
  disposeBridge = installShellBridge({ sessionUrl: '/token-one/sso/session' });
  await bootstrap();
});

onUnmounted(() => disposeBridge());

async function onSelect(key) {
  state.tab = key;
  if (key.startsWith('admin-')) {
    try {
      await loadAdminData();
    } catch (e) {
      ElMessage.error(e.message);
    }
  }
}
</script>

<template>
  <AppShell
    title="Token One"
    :tabs="TABS"
    :active="state.tab"
    :user="state.me"
    :loading="state.loading"
    :error="state.error"
    @select="onSelect"
    @retry="bootstrap"
  >
    <component :is="currentView" />
  </AppShell>
</template>
