<script setup>
import { computed, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import { loadAdminData, loadUserData, state } from '../store.js';
import { fmtPrice } from '../format.js';

const saving = ref(false);

/* ---------- 上游渠道 ---------- */
const upstreamDialog = reactive({ visible: false, id: null });
const upstreamForm = reactive({
  name: '',
  kind: 'OPENAI',
  status: 'ENABLED',
  baseUrl: '',
  apiKey: '',
  timeoutMs: 600000,
  maxRetries: 1,
});

function openUpstream(row) {
  upstreamDialog.id = row ? row.id : null;
  Object.assign(upstreamForm, {
    name: row ? row.name : '',
    kind: row ? row.kind : 'OPENAI',
    status: row ? row.status : 'ENABLED',
    baseUrl: row ? row.baseUrl : '',
    apiKey: '',
    timeoutMs: row ? row.timeoutMs : 600000,
    maxRetries: row ? row.maxRetries : 1,
  });
  upstreamDialog.visible = true;
}

async function saveUpstream() {
  if (!upstreamForm.name.trim() || !upstreamForm.baseUrl.trim()) {
    ElMessage.warning('上游名称与 Base URL 必填');
    return;
  }
  saving.value = true;
  try {
    await api.saveUpstream(upstreamDialog.id, {
      name: upstreamForm.name.trim(),
      kind: upstreamForm.kind,
      status: upstreamForm.status,
      baseUrl: upstreamForm.baseUrl.trim(),
      apiKey: upstreamForm.apiKey.trim(),
      timeoutMs: Number(upstreamForm.timeoutMs || 600000),
      maxRetries: Number(upstreamForm.maxRetries || 1),
    });
    upstreamDialog.visible = false;
    ElMessage.success(upstreamDialog.id ? '上游已更新' : '上游已新增');
    await loadAdminData();
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function testUpstream(row) {
  const loadingMsg = ElMessage({ message: '正在测试连通性…', duration: 0 });
  try {
    const r = await api.testUpstream(row.id);
    loadingMsg.close();
    if (r.ok) ElMessage.success(`连通成功（${r.latencyMs}ms，发现 ${r.modelCount} 个模型）`);
    else ElMessage.error(`连通失败：${r.error}`);
    await loadAdminData();
  } catch (e) {
    loadingMsg.close();
    ElMessage.error(e.message);
  }
}

async function syncModels(row) {
  const loadingMsg = ElMessage({ message: '正在拉取上游模型…', duration: 0 });
  try {
    const r = await api.syncUpstreamModels(row.id);
    loadingMsg.close();
    ElMessage.success(`拉取成功：共同步 ${r.synced} 个上游模型到候选池`);
    await loadAdminData();
  } catch (e) {
    loadingMsg.close();
    ElMessage.error(e.message);
  }
}

async function addManualModel(row) {
  let modelId;
  try {
    const res = await ElMessageBox.prompt('上游模型 ID', '手工添加上游模型', {
      confirmButtonText: '确认添加',
      cancelButtonText: '取消',
      inputPlaceholder: '例如：claude-sonnet-4-5',
      inputValidator: (v) => (v && v.trim() ? true : '请输入模型 ID'),
    });
    modelId = res.value.trim();
  } catch {
    return;
  }
  try {
    await api.addManualUpstreamModel(row.id, modelId);
    ElMessage.success('已加入上游候选模型池');
    await loadAdminData();
  } catch (e) {
    ElMessage.error(e.message);
  }
}

async function deleteUpstream(row) {
  const msg =
    `将同时删除该渠道关联的 ${row.publishedModelCount || 0} 个已发布模型及 ` +
    `${row.modelCount || 0} 个候选模型（历史用量与账单记录保留）。`;
  try {
    await ElMessageBox.confirm(msg, `确认删除渠道「${row.name}」？`, {
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
      type: 'warning',
    });
  } catch {
    return;
  }
  try {
    const r = await api.deleteUpstream(row.id);
    const count = r && r.deletedModels ? r.deletedModels.length : 0;
    ElMessage.success(`渠道已删除，并同步删除了 ${count} 个对应模型`);
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  }
}

/* ---------- 已发布模型 ---------- */
const modelDialog = reactive({ visible: false, id: null, code: '' });
const modelForm = reactive({
  displayName: '',
  status: 'ENABLED',
  inputPerMtok: 0,
  cachedInputPerMtok: 0,
  outputPerMtok: 0,
  roles: ['admin', 'user'],
});

function openEditModel(row) {
  modelDialog.id = row.id;
  modelDialog.code = row.code;
  Object.assign(modelForm, {
    displayName: row.displayName,
    status: row.status,
    inputPerMtok: row.inputPerMtok,
    cachedInputPerMtok: row.cachedInputPerMtok,
    outputPerMtok: row.outputPerMtok,
    roles: (row.grantedRoles || []).slice(),
  });
  modelDialog.visible = true;
}

async function saveModel() {
  saving.value = true;
  try {
    await api.updateModel(modelDialog.id, {
      displayName: modelForm.displayName.trim(),
      status: modelForm.status,
      inputPerMtok: Number(modelForm.inputPerMtok || 0),
      cachedInputPerMtok: Number(modelForm.cachedInputPerMtok || 0),
      outputPerMtok: Number(modelForm.outputPerMtok || 0),
      grantedRoles: modelForm.roles,
    });
    modelDialog.visible = false;
    ElMessage.success('模型配置已更新');
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function toggleModelStatus(row) {
  const next = row.status === 'ENABLED' ? 'DISABLED' : 'ENABLED';
  const action = next === 'DISABLED' ? '下架' : '重新上架';
  const tip =
    next === 'DISABLED'
      ? `下架后用户将无法继续看到或调用该模型，后续可随时重新上架。`
      : '重新上架后用户将恢复可见与调用。';
  try {
    await ElMessageBox.confirm(tip, `确认${action}模型「${row.code}」？`, {
      confirmButtonText: `确认${action}`,
      cancelButtonText: '取消',
      type: next === 'DISABLED' ? 'warning' : 'info',
    });
  } catch {
    return;
  }
  try {
    await api.updateModel(row.id, { status: next });
    ElMessage.success(`模型已${action}`);
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  }
}

async function deleteModel(row) {
  try {
    await ElMessageBox.confirm('移除后将退回待发布候选池（历史调用与账单保留）。', `确认移除模型「${row.code}」？`, {
      confirmButtonText: '确认移除',
      cancelButtonText: '取消',
      type: 'warning',
    });
  } catch {
    return;
  }
  try {
    await api.deleteModel(row.id);
    ElMessage.success('模型已移除');
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  }
}

/* ---------- 候选池发布 ---------- */
const publishDialog = reactive({ visible: false, candidate: null });
const publishForm = reactive({
  code: '',
  displayName: '',
  inputPerMtok: 2,
  cachedInputPerMtok: 0.2,
  outputPerMtok: 8,
  roles: ['admin', 'user'],
});

function openPublish(candidate) {
  publishDialog.candidate = candidate;
  Object.assign(publishForm, {
    code: candidate.upstreamModelId.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'),
    displayName: candidate.upstreamModelId,
    inputPerMtok: 2,
    cachedInputPerMtok: 0.2,
    outputPerMtok: 8,
    roles: ['admin', 'user'],
  });
  publishDialog.visible = true;
}

async function doPublish() {
  saving.value = true;
  try {
    await api.publishModel({
      upstreamModelId: publishDialog.candidate.id,
      code: publishForm.code.trim(),
      displayName: publishForm.displayName.trim(),
      inputPerMtok: Number(publishForm.inputPerMtok || 0),
      cachedInputPerMtok: Number(publishForm.cachedInputPerMtok || 0),
      outputPerMtok: Number(publishForm.outputPerMtok || 0),
      grantedRoles: publishForm.roles,
    });
    publishDialog.visible = false;
    ElMessage.success('模型已发布上线');
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

const unpublished = computed(() => state.admin.candidates.filter((c) => !c.published));

function routeText(routes) {
  if (!routes || !routes.length) return '—';
  return routes.map((r) => `${r.upstreamName} → ${r.upstreamModelName}`).join('; ');
}

function checkTag(ok) {
  if (ok === true) return { type: 'success', text: '正常' };
  if (ok === false) return { type: 'danger', text: '异常' };
  return { type: 'info', text: '未测试' };
}
</script>

<template>
  <div>
    <!-- 上游渠道 -->
    <div class="mg-card">
      <div class="mg-card-hd">
        <h3 class="mg-page-title">上游渠道配置</h3>
        <el-button type="primary" size="small" @click="openUpstream(null)">+ 新增渠道</el-button>
      </div>

      <el-table :data="state.admin.upstreams" size="small" style="width: 100%">
        <el-table-column label="名称" min-width="150">
          <template #default="{ row }"><strong>{{ row.name }}</strong></template>
        </el-table-column>
        <el-table-column label="协议" width="110">
          <template #default="{ row }">
            <el-tag size="small" type="primary" effect="plain">{{ row.kind }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="Base URL" min-width="220">
          <template #default="{ row }"><span class="mg-mono">{{ row.baseUrl }}</span></template>
        </el-table-column>
        <el-table-column label="已发布 / 候选" width="130" align="center">
          <template #default="{ row }">{{ row.publishedModelCount || 0 }} / {{ row.modelCount || 0 }}</template>
        </el-table-column>
        <el-table-column label="连通状态" width="110">
          <template #default="{ row }">
            <el-tag size="small" :type="checkTag(row.lastCheckOk).type">{{ checkTag(row.lastCheckOk).text }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'ENABLED' ? 'success' : 'info'">
              {{ row.status === 'ENABLED' ? '启用' : '停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" min-width="330">
          <template #default="{ row }">
            <div class="mg-row-actions">
              <el-button link type="primary" size="small" @click="openUpstream(row)">编辑</el-button>
              <el-button link type="primary" size="small" @click="testUpstream(row)">测试</el-button>
              <el-button link type="primary" size="small" @click="syncModels(row)">拉取模型</el-button>
              <el-button link type="primary" size="small" @click="addManualModel(row)">手工添加</el-button>
              <el-button link type="danger" size="small" @click="deleteUpstream(row)">删除渠道</el-button>
            </div>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="暂无上游渠道，请点击右上角「新增渠道」" :image-size="60" />
        </template>
      </el-table>
    </div>

    <!-- 已发布模型 -->
    <div class="mg-card">
      <div class="mg-card-hd">
        <h3 class="mg-page-title">已发布对外模型池 &amp; 计价</h3>
        <span class="mg-muted">单位：元 / 百万 Tokens</span>
      </div>

      <el-table :data="state.admin.models" size="small" style="width: 100%">
        <el-table-column label="对外模型 ID" min-width="170">
          <template #default="{ row }"><span class="mg-mono">{{ row.code }}</span></template>
        </el-table-column>
        <el-table-column prop="displayName" label="展示名" min-width="130" />
        <el-table-column label="上游路由" min-width="200">
          <template #default="{ row }">
            <span class="mg-mono" style="font-size: 12px">{{ routeText(row.routes) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="输入 / 缓存 / 输出" width="180" align="center">
          <template #default="{ row }">
            {{ fmtPrice(row.inputPerMtok) }} / {{ fmtPrice(row.cachedInputPerMtok) }} / {{ fmtPrice(row.outputPerMtok) }}
          </template>
        </el-table-column>
        <el-table-column label="默认角色授权" width="170">
          <template #default="{ row }">
            <el-tag v-if="(row.grantedRoles || []).includes('admin')" size="small" type="primary" effect="plain" style="margin-right: 4px">
              管理员
            </el-tag>
            <el-tag v-if="(row.grantedRoles || []).includes('user')" size="small" type="success" effect="plain">默认用户</el-tag>
            <span v-if="!(row.grantedRoles || []).length" class="mg-muted">仅单人授权</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'ENABLED' ? 'success' : 'info'">
              {{ row.status === 'ENABLED' ? '上架中' : '已下架' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="230">
          <template #default="{ row }">
            <div class="mg-row-actions">
              <el-button link type="primary" size="small" @click="openEditModel(row)">编辑与调价</el-button>
              <el-button
                link
                :type="row.status === 'ENABLED' ? 'warning' : 'success'"
                size="small"
                @click="toggleModelStatus(row)"
              >
                {{ row.status === 'ENABLED' ? '下架' : '重新上架' }}
              </el-button>
              <el-button link type="danger" size="small" @click="deleteModel(row)">删除</el-button>
            </div>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="暂无已发布模型，可从下方候选池发布上线" :image-size="60" />
        </template>
      </el-table>
    </div>

    <!-- 候选池 -->
    <div class="mg-card">
      <div class="mg-card-hd">
        <h3 class="mg-page-title">待发布上游候选模型（{{ unpublished.length }}）</h3>
        <span class="mg-muted">从上游拉取或手工添加后，在此手动发布上线</span>
      </div>

      <el-empty
        v-if="!unpublished.length"
        description="所有已拉取的上游模型均已发布；可点击上方「拉取模型」发现新模型"
        :image-size="60"
      />
      <el-table v-else :data="unpublished" size="small" style="width: 100%">
        <el-table-column prop="upstreamName" label="上游渠道" min-width="150" />
        <el-table-column label="上游原始模型 ID" min-width="220">
          <template #default="{ row }"><span class="mg-mono">{{ row.upstreamModelId }}</span></template>
        </el-table-column>
        <el-table-column prop="kind" label="类型" width="120" />
        <el-table-column label="操作" width="160">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="openPublish(row)">发布为对外模型</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 上游编辑弹窗 -->
    <el-dialog v-model="upstreamDialog.visible" :title="upstreamDialog.id ? '编辑上游渠道' : '新增上游渠道'" width="620px">
      <el-form label-width="120px" label-position="right">
        <el-form-item label="上游名称" required>
          <el-input v-model="upstreamForm.name" placeholder="例如：openai-main / deepseek-official" />
        </el-form-item>
        <el-form-item label="协议类型">
          <el-select v-model="upstreamForm.kind" style="width: 100%">
            <el-option label="OPENAI 兼容" value="OPENAI" />
            <el-option label="ANTHROPIC Messages" value="ANTHROPIC" />
          </el-select>
        </el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="upstreamForm.status">
            <el-radio value="ENABLED">启用</el-radio>
            <el-radio value="DISABLED">停用</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="Base URL" required>
          <el-input v-model="upstreamForm.baseUrl" placeholder="https://api.example.com（无需带 /v1）" />
        </el-form-item>
        <el-form-item :label="upstreamDialog.id ? '上游 API Key' : '上游 API Key（必填）'">
          <el-input
            v-model="upstreamForm.apiKey"
            type="password"
            show-password
            :placeholder="upstreamDialog.id ? '留空则保持原密钥不变' : 'sk-...'"
          />
        </el-form-item>
        <el-form-item label="超时时间 (ms)">
          <el-input-number v-model="upstreamForm.timeoutMs" :min="1000" :step="1000" style="width: 200px" />
        </el-form-item>
        <el-form-item label="重试次数">
          <el-input-number v-model="upstreamForm.maxRetries" :min="0" :max="5" style="width: 200px" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="upstreamDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveUpstream">保存</el-button>
      </template>
    </el-dialog>

    <!-- 模型编辑弹窗 -->
    <el-dialog v-model="modelDialog.visible" :title="`编辑模型与单价 — ${modelDialog.code}`" width="620px">
      <el-form label-width="120px">
        <el-form-item label="展示名称">
          <el-input v-model="modelForm.displayName" />
        </el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="modelForm.status">
            <el-radio value="ENABLED">启用</el-radio>
            <el-radio value="DISABLED">停用</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-row :gutter="12">
          <el-col :span="8">
            <el-form-item label="输入单价" label-width="80px">
              <el-input-number v-model="modelForm.inputPerMtok" :min="0" :precision="2" :step="0.1" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="缓存单价" label-width="80px">
              <el-input-number v-model="modelForm.cachedInputPerMtok" :min="0" :precision="2" :step="0.1" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="输出单价" label-width="80px">
              <el-input-number v-model="modelForm.outputPerMtok" :min="0" :precision="2" :step="0.1" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="默认角色授权">
          <el-checkbox-group v-model="modelForm.roles">
            <el-checkbox value="admin">管理员 (admin)</el-checkbox>
            <el-checkbox value="user">默认用户 (user)</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="modelDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveModel">保存</el-button>
      </template>
    </el-dialog>

    <!-- 发布弹窗 -->
    <el-dialog v-model="publishDialog.visible" title="发布为对外模型" width="620px">
      <el-form label-width="130px">
        <el-form-item label="来源上游">
          <el-input
            :model-value="publishDialog.candidate ? `${publishDialog.candidate.upstreamName} / ${publishDialog.candidate.upstreamModelId}` : ''"
            disabled
          />
        </el-form-item>
        <el-form-item label="对外模型标识" required>
          <el-input v-model="publishForm.code" />
        </el-form-item>
        <el-form-item label="展示名称" required>
          <el-input v-model="publishForm.displayName" />
        </el-form-item>
        <el-row :gutter="12">
          <el-col :span="8">
            <el-form-item label="输入单价" label-width="80px">
              <el-input-number v-model="publishForm.inputPerMtok" :min="0" :precision="2" :step="0.1" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="缓存单价" label-width="80px">
              <el-input-number v-model="publishForm.cachedInputPerMtok" :min="0" :precision="2" :step="0.1" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="输出单价" label-width="80px">
              <el-input-number v-model="publishForm.outputPerMtok" :min="0" :precision="2" :step="0.1" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="默认角色授权">
          <el-checkbox-group v-model="publishForm.roles">
            <el-checkbox value="admin">管理员 (admin)</el-checkbox>
            <el-checkbox value="user">默认用户 (user)</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="publishDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="doPublish">确认发布</el-button>
      </template>
    </el-dialog>
  </div>
</template>
