<script setup>
import { computed, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { fmtYuan } from '@mg/shell';
import { api } from '../api.js';
import { loadAdminData, loadUserData, state } from '../store.js';

const saving = ref(false);

/* ---------- 模型授权 ---------- */
const modelsDialog = reactive({ visible: false, user: null, selected: [] });

function openModels(row) {
  modelsDialog.user = row;
  modelsDialog.selected = (row.effectiveModelIds || []).slice();
  modelsDialog.visible = true;
}

async function saveModels() {
  saving.value = true;
  try {
    await api.setUserModels(modelsDialog.user.id, modelsDialog.selected);
    modelsDialog.visible = false;
    ElMessage.success('用户模型权限已更新');
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

/* ---------- 月度额度 ---------- */
const quotaDialog = reactive({ visible: false, user: null, value: 0 });

function openQuota(row) {
  quotaDialog.user = row;
  quotaDialog.value = Number(row.monthlyQuotaYuan || 0);
  quotaDialog.visible = true;
}

async function saveQuota() {
  saving.value = true;
  try {
    await api.setUserQuota(quotaDialog.user.id, Number(quotaDialog.value || 0));
    quotaDialog.visible = false;
    ElMessage.success('用户月度额度已更新并当月生效');
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

/* ---------- 充值 ---------- */
const rechargeDialog = reactive({ visible: false, user: null, amount: 50, note: '管理员手动充值' });

function openRecharge(row) {
  rechargeDialog.user = row;
  rechargeDialog.amount = 50;
  rechargeDialog.note = '管理员手动充值';
  rechargeDialog.visible = true;
}

async function doRecharge() {
  saving.value = true;
  try {
    const r = await api.recharge(rechargeDialog.user.id, Number(rechargeDialog.amount || 0), rechargeDialog.note.trim());
    rechargeDialog.visible = false;
    ElMessage.success(`充值成功，当前余额 ¥${r.balanceYuan}`);
    await Promise.all([loadAdminData(), loadUserData()]);
  } catch (e) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

/* ---------- 启用/停用 ---------- */
async function toggleStatus(row) {
  const next = row.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
  const label = next === 'ACTIVE' ? '启用' : '停用';
  try {
    await ElMessageBox.confirm(`确认将该用户状态切换为${label}？`, `${label}用户`, {
      confirmButtonText: `确认${label}`,
      cancelButtonText: '取消',
      type: next === 'ACTIVE' ? 'info' : 'warning',
    });
  } catch {
    return;
  }
  try {
    await api.setUserStatus(row.id, next);
    ElMessage.success('状态已更新');
    await loadAdminData();
  } catch (e) {
    ElMessage.error(e.message);
  }
}

const modelOptions = computed(() =>
  state.admin.models.map((m) => ({
    id: m.id,
    label: `${m.displayName}（${m.code}）`,
    price: `¥${m.inputPerMtok} / ¥${m.outputPerMtok}`,
    off: m.status !== 'ENABLED',
  })),
);
</script>

<template>
  <div>
    <div class="mg-card">
      <div class="mg-card-hd">
        <div>
          <h3 class="mg-page-title">用户管理（当期：{{ state.admin.period }}）</h3>
          <div class="mg-muted">用户类别（管理员 / 默认用户）与 MetaOS 应用角色自动同步</div>
        </div>
      </div>

      <el-empty v-if="!state.admin.users.length" description="暂无已登录用户" :image-size="70" />
      <el-table v-else :data="state.admin.users" size="small" style="width: 100%">
        <el-table-column label="用户" min-width="130">
          <template #default="{ row }"><strong>{{ row.displayName }}</strong></template>
        </el-table-column>
        <el-table-column label="账号" min-width="140">
          <template #default="{ row }"><span class="mg-mono">{{ row.username }}</span></template>
        </el-table-column>
        <el-table-column label="类别" width="110">
          <template #default="{ row }">
            <el-tag size="small" :type="row.userType === 'ADMIN' ? 'primary' : 'info'" effect="plain">
              {{ row.userType === 'ADMIN' ? '管理员' : '默认用户' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="可用模型" width="100" align="center">
          <template #default="{ row }">{{ (row.effectiveModelIds || []).length }} 个</template>
        </el-table-column>
        <el-table-column label="月度额度（剩余 / 总额）" width="200" align="center">
          <template #default="{ row }">¥ {{ row.periodRemainingYuan }} / ¥ {{ row.monthlyQuotaYuan }}</template>
        </el-table-column>
        <el-table-column label="永久余额" width="120" align="right">
          <template #default="{ row }"><strong>¥ {{ row.balanceYuan }}</strong></template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'ACTIVE' ? 'success' : 'danger'">
              {{ row.status === 'ACTIVE' ? '正常' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" min-width="280">
          <template #default="{ row }">
            <div class="mg-row-actions">
              <el-button link type="primary" size="small" @click="openModels(row)">配置模型</el-button>
              <el-button link type="primary" size="small" @click="openQuota(row)">配置月额度</el-button>
              <el-button link type="primary" size="small" @click="openRecharge(row)">充值</el-button>
              <el-button
                link
                :type="row.status === 'ACTIVE' ? 'danger' : 'success'"
                size="small"
                @click="toggleStatus(row)"
              >
                {{ row.status === 'ACTIVE' ? '停用' : '启用' }}
              </el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 模型授权 -->
    <el-dialog v-model="modelsDialog.visible" :title="`配置可用模型 — ${modelsDialog.user?.displayName || ''}`" width="640px">
      <div class="mg-muted" style="margin-bottom: 10px">直接勾选该用户可调用的模型（实时生效，自动覆盖角色默认权限）：</div>
      <el-checkbox-group v-model="modelsDialog.selected">
        <div v-for="m in modelOptions" :key="m.id" style="margin-bottom: 6px">
          <el-checkbox :value="m.id">
            {{ m.label }}
            <el-tag v-if="m.off" size="small" type="info" style="margin-left: 6px">已下架</el-tag>
            <span class="mg-muted" style="margin-left: 8px">{{ m.price }}</span>
          </el-checkbox>
        </div>
      </el-checkbox-group>
      <template #footer>
        <el-button @click="modelsDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveModels">保存授权</el-button>
      </template>
    </el-dialog>

    <!-- 月度额度 -->
    <el-dialog v-model="quotaDialog.visible" :title="`配置月度固定额度 — ${quotaDialog.user?.displayName || ''}`" width="520px">
      <el-form label-width="150px">
        <el-form-item label="每月固定额度（元）">
          <el-input-number v-model="quotaDialog.value" :min="0" :step="10" style="width: 200px" />
        </el-form-item>
      </el-form>
      <div class="mg-muted">
        当月立即生效，每月 1 日自动重置。当前周期（{{ state.admin.period }}）已消耗：
        {{ fmtYuan(quotaDialog.user?.periodUsedMicro) }}
      </div>
      <template #footer>
        <el-button @click="quotaDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveQuota">保存额度</el-button>
      </template>
    </el-dialog>

    <!-- 充值 -->
    <el-dialog v-model="rechargeDialog.visible" :title="`账户充值 — ${rechargeDialog.user?.displayName || ''}`" width="520px">
      <div class="mg-muted" style="margin-bottom: 12px">
        当前永久余额：<strong>¥ {{ rechargeDialog.user?.balanceYuan }}</strong>
      </div>
      <el-form label-width="120px">
        <el-form-item label="充值金额（元）">
          <el-input-number v-model="rechargeDialog.amount" :step="10" style="width: 200px" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="rechargeDialog.note" />
        </el-form-item>
      </el-form>
      <div class="mg-muted">填负数可冲正。</div>
      <template #footer>
        <el-button @click="rechargeDialog.visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="doRecharge">确认充值</el-button>
      </template>
    </el-dialog>
  </div>
</template>
