<script setup>
import { ElMessage } from 'element-plus';
import { state } from '../store.js';
import { fmtPrice } from '../format.js';

function copyCode(code) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(code).then(
      () => ElMessage.success('模型 ID 已复制'),
      () => ElMessage.error('复制失败'),
    );
  }
}
</script>

<template>
  <div class="mg-card">
    <div class="mg-card-hd">
      <h3 class="mg-page-title">我的已授权模型与单价</h3>
      <span class="mg-muted">单位：元 / 百万 Tokens</span>
    </div>

    <el-empty v-if="!state.myModels.length" description="当前账号暂未分配可访问模型，请联系管理员授权" :image-size="70" />
    <el-table v-else :data="state.myModels" size="small" style="width: 100%">
      <el-table-column label="模型标识 (model)" min-width="200">
        <template #default="{ row }">
          <span class="mg-mono">{{ row.code }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="displayName" label="展示名称" min-width="140" />
      <el-table-column label="类型" width="110">
        <template #default="{ row }">
          <el-tag size="small" type="primary" effect="plain">{{ row.kind }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="输入单价" width="110">
        <template #default="{ row }">{{ fmtPrice(row.inputPerMtok) }}</template>
      </el-table-column>
      <el-table-column label="缓存读取" width="110">
        <template #default="{ row }">{{ fmtPrice(row.cachedInputPerMtok) }}</template>
      </el-table-column>
      <el-table-column label="输出单价" width="110">
        <template #default="{ row }">{{ fmtPrice(row.outputPerMtok) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="100">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="copyCode(row.code)">复制 ID</el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>
