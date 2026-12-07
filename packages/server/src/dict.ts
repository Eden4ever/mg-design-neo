import type { DictItem, DictType, User } from './types.ts';
import { shellError } from './types.ts';
import type { ShellStore } from './store.ts';
import type { AccessService } from './access.ts';

export interface SeedDictDefinition {
  code: string;
  name: string;
  remark?: string;
  items: Array<{ label: string; value: string; sort?: number; tagColor?: string; remark?: string }>;
}

/**
 * 若依风格数据字典服务（按 tenantId 严格隔离）：
 * - 租户管理员管理字典类型与字典项 CRUD
 * - 本租户任意已登录用户可通过 getActiveItems 读取启用项（供前端 useDict Hook 使用）
 */
export class DictService {
  private readonly store: ShellStore;
  private readonly access: AccessService;

  constructor(store: ShellStore, access: AccessService) {
    this.store = store;
    this.access = access;
  }

  async listTypes(tenantId: string, keyword?: string): Promise<DictType[]> {
    return this.store.repo.listDictTypes(tenantId, keyword);
  }

  async createType(
    actor: User,
    input: { code: string; name: string; status?: DictType['status']; remark?: string },
  ): Promise<DictType> {
    this.access.requireTenantAdmin(actor);
    const code = input.code.trim();
    const name = input.name.trim();
    if (!code || !name) throw shellError(400, 'invalid_dict_type', '字典编码与名称不能为空');
    const existing = await this.store.repo.findDictType(actor.tenantId, code);
    if (existing) throw shellError(409, 'dict_type_exists', `字典编码已存在: ${code}`);

    const now = Date.now();
    const dictType: DictType = {
      id: this.store.nextId('dtype'),
      tenantId: actor.tenantId,
      code,
      name,
      status: input.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
      remark: (input.remark || '').trim(),
      createdAt: now,
      updatedAt: now,
    };
    await this.store.repo.saveDictType(dictType);
    await this.access.recordAudit(actor, 'create-dict-type', code, `新建字典类型 ${name}`);
    return dictType;
  }

  async updateType(
    actor: User,
    code: string,
    input: { name?: string; status?: DictType['status']; remark?: string },
  ): Promise<DictType> {
    this.access.requireTenantAdmin(actor);
    const existing = await this.store.repo.findDictType(actor.tenantId, code);
    if (!existing) throw shellError(404, 'dict_type_not_found', '字典类型不存在');

    if (input.name !== undefined) {
      const nextName = input.name.trim();
      if (!nextName) throw shellError(400, 'invalid_dict_type', '字典名称不能为空');
      existing.name = nextName;
    }
    if (input.status !== undefined) {
      existing.status = input.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE';
    }
    if (input.remark !== undefined) {
      existing.remark = input.remark.trim();
    }
    existing.updatedAt = Date.now();
    await this.store.repo.saveDictType(existing);
    await this.access.recordAudit(actor, 'update-dict-type', code, `更新字典类型 ${existing.name}`);
    return existing;
  }

  async deleteType(actor: User, code: string): Promise<void> {
    this.access.requireTenantAdmin(actor);
    const existing = await this.store.repo.findDictType(actor.tenantId, code);
    if (!existing) throw shellError(404, 'dict_type_not_found', '字典类型不存在');
    await this.store.repo.deleteDictItemsByCode(actor.tenantId, code);
    await this.store.repo.deleteDictType(actor.tenantId, code);
    await this.access.recordAudit(actor, 'delete-dict-type', code, `删除字典类型 ${existing.name}`);
  }

  async listItems(tenantId: string, dictCode: string, activeOnly = false): Promise<DictItem[]> {
    if (activeOnly) {
      const type = await this.store.repo.findDictType(tenantId, dictCode);
      if (!type || type.status !== 'ACTIVE') return [];
    }
    return this.store.repo.listDictItems(tenantId, dictCode, activeOnly);
  }

  async createItem(
    actor: User,
    input: {
      dictCode: string;
      label: string;
      value: string;
      sort?: number;
      tagColor?: string;
      status?: DictItem['status'];
      remark?: string;
    },
  ): Promise<DictItem> {
    this.access.requireTenantAdmin(actor);
    const dictCode = input.dictCode.trim();
    const label = input.label.trim();
    const value = input.value.trim();
    if (!dictCode || !label || !value) throw shellError(400, 'invalid_dict_item', '字典编码、标签和键值不能为空');
    const type = await this.store.repo.findDictType(actor.tenantId, dictCode);
    if (!type) throw shellError(404, 'dict_type_not_found', '所属字典类型不存在');

    const siblings = await this.store.repo.listDictItems(actor.tenantId, dictCode, false);
    if (siblings.some((item) => item.value === value)) {
      throw shellError(409, 'dict_item_exists', `字典值已存在: ${value}`);
    }

    const now = Date.now();
    const item: DictItem = {
      id: this.store.nextId('ditem'),
      tenantId: actor.tenantId,
      dictCode,
      label,
      value,
      sort: Number.isFinite(input.sort) ? Number(input.sort) : siblings.length + 1,
      tagColor: (input.tagColor || 'default').trim() || 'default',
      status: input.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
      remark: (input.remark || '').trim(),
      createdAt: now,
      updatedAt: now,
    };
    await this.store.repo.saveDictItem(item);
    await this.access.recordAudit(actor, 'create-dict-item', `${dictCode}:${value}`, `新增字典项 ${label}`);
    return item;
  }

  async updateItem(
    actor: User,
    id: string,
    input: {
      label?: string;
      value?: string;
      sort?: number;
      tagColor?: string;
      status?: DictItem['status'];
      remark?: string;
    },
  ): Promise<DictItem> {
    this.access.requireTenantAdmin(actor);
    const existing = await this.store.repo.findDictItemById(actor.tenantId, id);
    if (!existing) throw shellError(404, 'dict_item_not_found', '字典项不存在');

    if (input.label !== undefined) {
      const label = input.label.trim();
      if (!label) throw shellError(400, 'invalid_dict_item', '字典标签不能为空');
      existing.label = label;
    }
    if (input.value !== undefined) {
      const value = input.value.trim();
      if (!value) throw shellError(400, 'invalid_dict_item', '字典键值不能为空');
      const siblings = await this.store.repo.listDictItems(actor.tenantId, existing.dictCode, false);
      if (siblings.some((item) => item.id !== existing.id && item.value === value)) {
        throw shellError(409, 'dict_item_exists', `字典值已存在: ${value}`);
      }
      existing.value = value;
    }
    if (input.sort !== undefined && Number.isFinite(input.sort)) existing.sort = Number(input.sort);
    if (input.tagColor !== undefined) existing.tagColor = input.tagColor.trim() || 'default';
    if (input.status !== undefined) existing.status = input.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE';
    if (input.remark !== undefined) existing.remark = input.remark.trim();

    existing.updatedAt = Date.now();
    await this.store.repo.saveDictItem(existing);
    await this.access.recordAudit(
      actor,
      'update-dict-item',
      `${existing.dictCode}:${existing.value}`,
      `更新字典项 ${existing.label}`,
    );
    return existing;
  }

  async deleteItem(actor: User, id: string): Promise<void> {
    this.access.requireTenantAdmin(actor);
    const existing = await this.store.repo.findDictItemById(actor.tenantId, id);
    if (!existing) throw shellError(404, 'dict_item_not_found', '字典项不存在');
    await this.store.repo.deleteDictItem(actor.tenantId, id);
    await this.access.recordAudit(
      actor,
      'delete-dict-item',
      `${existing.dictCode}:${existing.value}`,
      `删除字典项 ${existing.label}`,
    );
  }

  /** 为指定租户幂等初始化默认业务字典（已存在的字典编码不覆盖）。 */
  async seedDefaults(tenantId: string, defs: SeedDictDefinition[]): Promise<void> {
    const now = Date.now();
    for (const def of defs) {
      const existing = await this.store.repo.findDictType(tenantId, def.code);
      if (existing) continue;
      await this.store.repo.saveDictType({
        id: this.store.nextId('dtype'),
        tenantId,
        code: def.code,
        name: def.name,
        status: 'ACTIVE',
        remark: def.remark || '',
        createdAt: now,
        updatedAt: now,
      });
      for (let i = 0; i < def.items.length; i += 1) {
        const entry = def.items[i]!;
        await this.store.repo.saveDictItem({
          id: this.store.nextId('ditem'),
          tenantId,
          dictCode: def.code,
          label: entry.label,
          value: entry.value,
          sort: entry.sort ?? i + 1,
          tagColor: entry.tagColor || 'default',
          status: 'ACTIVE',
          remark: entry.remark || '',
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  }
}
