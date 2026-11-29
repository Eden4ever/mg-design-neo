<script setup>
import { computed, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, PUBLIC_BASE_URL } from '../api.js';
import { state, clearFirstKey } from '../store.js';
import { fmtYuan, fmtNum } from '../format.js';

const busy = ref(false);

const quota = computed(() => {
  const s = state.summary || {};
  const total = Number(s.quotaTotalMicro || 0);
  const used = Number(s.quotaUsedMicro || 0);
  const remaining = s.quotaRemainingMicro != null ? Number(s.quotaRemainingMicro) : Math.max(0, total - used);
  return {
    total,
    used,
    remaining,
    totalYuan: s.quotaTotalYuan,
    remainingYuan: s.quotaRemainingYuan,
    percent: total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0,
  };
});

const balance = computed(() => state.summary || {});

const sampleKey = computed(() => {
  const active = state.keys.find((k) => (k.status || '').toUpperCase() === 'ACTIVE');
  if (active && state.revealed[active.id]) return state.revealed[active.id];
  if (state.firstKey) return state.firstKey;
  return 'sk-请点击上方查看并复制你的API_Key';
});

const firstModel = computed(() => (state.myModels[0] && state.myModels[0].code) || 'gpt-6.2-astra');

const curlSnippet = computed(
  () =>
    `curl ${PUBLIC_BASE_URL}/v1/chat/completions \\\n` +
    `  -H "Authorization: Bearer ${sampleKey.value}" \\\n` +
    '  -H "Content-Type: application/json" \\\n' +
    `  -d '{"model":"${firstModel.value}","messages":[{"role":"user","content":"你好"}]}'`,
);

async function copy(text, tip = '已复制到剪贴板') {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    ElMessage.success(tip);
  } catch {
    ElMessage.error('复制失败，请手动选择文本');
  }
}

async function revealKey(row) {
  try {
    const res = await api.revealKey(row.id);
    const value = res.key || res.plaintext || res.secret || '';
    if (!value) throw new Error('未能获取密钥明文');
    state.revealed[row.id] = value;
    await copy(value);
  } catch (e) {
    ElMessage.error(e.message);
  }
}

async function revokeKey(row) {
  try {
    await ElMessageBox.confirm('确认吊销该 API Key？吊销后立即失效且不可恢复。', '吊销 API 密钥', {
      confirmButtonText: '确认吊销',
      cancelButtonText: '取消',
      type: 'warning',
    });
  } catch {
    return;
  }
  try {
    await api.revokeKey(row.id);
    delete state.revealed[row.id];
    state.keys = await api.keys();
    ElMessage.success('密钥已吊销');
  } catch (e) {
    ElMessage.error(e.message);
  }
}

async function createKey() {
  let name;
  try {
    const res = await ElMessageBox.prompt('密钥名称', '新建 API 密钥', {
      confirmButtonText: '生成密钥',
      cancelButtonText: '取消',
      inputValue: '工作密钥',
      inputPlaceholder: '例如：Claude Code / Cursor',
      inputValidator: (v) => (v && v.trim() ? true : '请输入名称'),
    });
    name = res.value.trim();
  } catch {
    return;
  }
  busy.value = true;
  try {
    const res = await api.createKey(name);
    const value = res.key || res.plaintext || '';
    if (value) {
      state.firstKey = value;
      await copy(value, '新密钥已生成并复制到剪贴板');
    } else {
      ElMessage.success('新密钥已生成');
    }
    state.keys = await api.keys();
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    busy.value = false;
  }
}

function keyCell(row) {
  if (state.revealed[row.id]) return state.revealed[row.id];
  return `${row.prefix || 'sk-***'}••••••••`;
}

function dismissBanner() {
  clearFirstKey();
}
</script>

<template>
  <div>
    <el-alert
      v-if="state.firstKey"
      type="success"
      :closable="true"
      show-icon
      style="margin-bottom: 16px"
      @close="dismissBanner"
    >
      <template #title>
        默认 API Key 已自动生成：<span class="mg-mono">{{ state.firstKey }}</span>
        <el-button link type="primary" size="small" style="margin-left: 8px" @click="copy(state.firstKey, '密钥已复制')">
          复制密钥
        </el-button>
      </template>
    </el-alert>

    <el-row :gutter="16" style="margin-bottom: 16px">
      <el-col :xs="24" :sm="8">
        <div class="mg-card" style="margin-bottom: 0">
          <div class="mg-kpi-label">当月剩余固定额度</div>
          <div class="mg-kpi-val">{{ fmtYuan(quota.remaining, quota.remainingYuan) }}</div>
          <el-progress :percentage="quota.percent" :show-text="false" style="margin-top: 10px" />
          <div class="mg-kpi-sub">
            已用 {{ fmtYuan(quota.used) }} / 总额 {{ fmtYuan(quota.total, quota.totalYuan) }}（每月自动重置）
          </div>
        </div>
      </el-col>
      <el-col :xs="24" :sm="8">
        <div class="mg-card" style="margin-bottom: 0">
          <div class="mg-kpi-label">永久充值余额</div>
          <div class="mg-kpi-val">{{ fmtYuan(balance.balanceMicro, balance.balanceYuan) }}</div>
          <div class="mg-kpi-sub">当月额度用尽后自动衔接扣减，跨月永久有效</div>
        </div>
      </el-col>
      <el-col :xs="24" :sm="8">
        <div class="mg-card" style="margin-bottom: 0">
          <div class="mg-kpi-label">可用模型数</div>
          <div class="mg-kpi-val">{{ state.myModels.length }}</div>
          <div class="mg-kpi-sub">当前账号授权可调用的模型总数</div>
        </div>
      </el-col>
    </el-row>

    <div class="mg-card">
      <div class="mg-card-hd">
        <h3 class="mg-page-title">我的 API 密钥</h3>
        <el-button type="primary" size="small" :loading="busy" @click="createKey">+ 新建密钥</el-button>
      </div>

      <el-empty v-if="!state.keys.length" description="暂无可用密钥，请点击右上角新建" :image-size="70" />
      <el-table v-else :data="state.keys" size="small" style="width: 100%">
        <el-table-column label="名称" min-width="140">
          <template #default="{ row }">{{ row.name || '默认密钥' }}</template>
        </el-table-column>
        <el-table-column label="密钥" min-width="260">
          <template #default="{ row }">
            <span class="mg-mono">{{ keyCell(row) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag :type="(row.status || '').toUpperCase() === 'ACTIVE' ? 'success' : 'info'" size="small">
              {{ (row.status || '').toUpperCase() === 'ACTIVE' ? '启用中' : row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="180">
          <template #default="{ row }">
            <template v-if="(row.status || '').toUpperCase() === 'ACTIVE'">
              <el-button link type="primary" size="small" @click="revealKey(row)">查看并复制</el-button>
              <el-button link type="danger" size="small" @click="revokeKey(row)">吊销</el-button>
            </template>
            <span v-else class="mg-muted">—</span>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="mg-card">
      <div class="mg-card-hd">
        <h3 class="mg-page-title">快速接入指南（OpenAI / Cursor / Claude Code）</h3>
        <el-button size="small" @click="copy(curlSnippet, '示例已复制')">复制示例</el-button>
      </div>
      <div class="mg-muted" style="margin-bottom: 10px">
        Base URL：
        <el-tag size="small" type="primary" effect="plain">{{ PUBLIC_BASE_URL }}/v1</el-tag>
        （Anthropic 协议填写
        <el-tag size="small" type="primary" effect="plain">{{ PUBLIC_BASE_URL }}</el-tag>
        ）
      </div>
      <div class="mg-code-box">{{ curlSnippet }}</div>
    </div>

    <div class="mg-card">
      <div class="mg-card-hd">
        <h3 class="mg-page-title">用量概览</h3>
        <span class="mg-muted">最近 {{ Math.min(state.usage.length, 5) }} 条</span>
      </div>
      <el-descriptions :column="2" size="small" border>
        <el-descriptions-item label="本月已用 tokens">
          {{ fmtNum(state.usage.reduce((s, u) => s + Number(u.promptTokens || 0) + Number(u.completionTokens || 0), 0)) }}
        </el-descriptions-item>
        <el-descriptions-item label="最近调用次数">{{ state.usage.length }}</el-descriptions-item>
      </el-descriptions>
    </div>
  </div>
</template>
