<script setup>
import { computed } from 'vue';

/**
 * 应用外壳：顶栏 + 导航 + 用户区 + 内容区。
 * 各应用只传配置，不重复实现布局。
 */
const props = defineProps({
  title: { type: String, default: 'MetaOS 应用' },
  tabs: { type: Array, default: () => [] },
  active: { type: String, default: '' },
  user: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  skeletonRows: { type: Number, default: 8 },
});

const emit = defineEmits(['select', 'retry']);

const visibleTabs = computed(() => props.tabs.filter((t) => !t.adminOnly || (props.user && props.user.isAdmin)));
const userName = computed(() => (props.user ? props.user.displayName || props.user.username : ''));
</script>

<template>
  <div class="mg-shell">
    <nav class="mg-navbar">
      <span class="mg-brand">{{ title }}</span>
      <el-button
        v-for="t in visibleTabs"
        :key="t.key"
        size="small"
        :type="active === t.key ? 'primary' : 'default'"
        :text="active !== t.key"
        @click="emit('select', t.key)"
      >
        {{ t.label }}
      </el-button>
      <div class="mg-spacer" />
      <template v-if="user">
        <el-tag :type="user.isAdmin ? 'primary' : 'info'" size="small" effect="light">
          {{ user.isAdmin ? '管理员' : '默认用户' }}
        </el-tag>
        <span class="mg-muted mg-user">{{ userName }}</span>
      </template>
      <span v-else class="mg-muted">加载中…</span>
    </nav>

    <main class="mg-main">
      <el-result v-if="error" icon="error" title="加载失败" :sub-title="error">
        <template #extra>
          <el-button type="primary" @click="emit('retry')">重试</el-button>
        </template>
      </el-result>
      <el-skeleton v-else-if="loading" :rows="skeletonRows" animated />
      <slot v-else />
    </main>
  </div>
</template>
