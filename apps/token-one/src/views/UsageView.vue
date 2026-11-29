<script setup>
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { state } from '../store.js';
import { fmtYuan, fmtNum } from '../format.js';

const loading = ref(false);

async function reload() {
  loading.value = true;
  try {
    state.usage = await api.usage(50);
    ElMessage.success('已刷新');
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="mg-card">
    <div class="mg-card-hd">
      <h3 class="mg-page-title">最近调用与消耗记录</h3>
      <el-button size="small" :loading="loading" @click="reload">刷新</el-button>
    </div>

    <el-empty v-if="!state.usage.length" description="暂无调用记录" :image-size="70" />
    <el-table v-else :data="state.usage" size="small" style="width: 100%">
      <el-table-column label="模型" min-width="180">
        <template #default="{ row }">
          <span class="mg-mono">{{ row.model || row.modelCode || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="输入 Tokens" width="130" align="right">
        <template #default="{ row }">{{ fmtNum(row.promptTokens) }}</template>
      </el-table-column>
      <el-table-column label="输出 Tokens" width="130" align="right">
        <template #default="{ row }">{{ fmtNum(row.completionTokens) }}</template>
      </el-table-column>
      <el-table-column label="费用" width="130" align="right">
        <template #default="{ row }">{{ fmtYuan(row.costMicro, row.costYuan) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="110">
        <template #default="{ row }">
          <el-tag :type="row.status === 'OK' ? 'success' : 'danger'" size="small">{{ row.status || 'OK' }}</el-tag>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>
