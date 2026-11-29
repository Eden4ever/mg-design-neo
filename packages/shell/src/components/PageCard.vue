<script setup>
/** 统一卡片：标题 + 说明 + 右上操作 + 内容。 */
defineProps({
  title: { type: String, default: '' },
  sub: { type: String, default: '' },
});
</script>

<template>
  <div class="mg-card">
    <div v-if="title || $slots.actions" class="mg-card-hd">
      <div>
        <h3 class="mg-page-title">{{ title }}</h3>
        <div v-if="sub" class="mg-muted">{{ sub }}</div>
      </div>
      <div class="mg-card-actions">
        <slot name="actions" />
      </div>
    </div>
    <slot />
  </div>
</template>
