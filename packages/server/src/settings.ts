import type { TenantSettings, User } from './types.ts';
import { shellError } from './types.ts';
import type { ShellStore } from './store.ts';
import type { AccessService } from './access.ts';

const VALID_LOGO_TYPES = new Set(['text', 'preset', 'url']);
const VALID_ANNOUNCEMENT_TYPES = new Set(['info', 'warning', 'success']);
const VALID_THEME_MODES = new Set(['light', 'dark']);
const VALID_NAV_MODES = new Set(['top', 'side', 'mix']);

/**
 * 租户级系统配置服务：
 * - 管理品牌名称、副标题、Logo 图标（首字/内置图标/图片 URL 或上传）、页脚版权
 * - 管理全局安全水印、系统公告条与新成员默认主题/导航模式
 */
export class SettingsService {
  private readonly store: ShellStore;
  private readonly access: AccessService;

  constructor(store: ShellStore, access: AccessService) {
    this.store = store;
    this.access = access;
  }

  defaultsFor(tenantId: string): TenantSettings {
    return {
      tenantId,
      systemName: this.store.manifest.title,
      systemSubtitle: '',
      logoType: 'text',
      logoValue: '',
      copyright: '',
      watermarkEnabled: false,
      announcement: '',
      announcementType: 'info',
      defaultPrimaryColor: '#0052d9',
      defaultThemeMode: 'light',
      defaultNavMode: 'top',
      updatedAt: 0,
    };
  }

  async getForTenant(tenantId: string): Promise<TenantSettings> {
    const stored = await this.store.repo.getTenantSettings(tenantId);
    return { ...this.defaultsFor(tenantId), ...(stored || {}) };
  }

  async update(
    actor: User,
    patch: Partial<Omit<TenantSettings, 'tenantId' | 'updatedAt'>>,
  ): Promise<TenantSettings> {
    this.access.requireTenantAdmin(actor);
    const current = await this.getForTenant(actor.tenantId);

    const systemName = patch.systemName !== undefined ? patch.systemName.trim() : current.systemName;
    if (!systemName || systemName.length > 40) {
      throw shellError(400, 'invalid_system_name', '系统名称不能为空且不超过 40 字符');
    }

    const systemSubtitle = patch.systemSubtitle !== undefined ? patch.systemSubtitle.trim() : current.systemSubtitle;
    if (systemSubtitle.length > 80) {
      throw shellError(400, 'invalid_system_subtitle', '系统副标题不能超过 80 字符');
    }

    const logoType = patch.logoType !== undefined ? patch.logoType : current.logoType;
    if (!VALID_LOGO_TYPES.has(logoType)) {
      throw shellError(400, 'invalid_logo_type', '不支持的图标类型');
    }

    const logoValue = patch.logoValue !== undefined ? patch.logoValue.trim() : current.logoValue;
    if (logoType === 'url' && logoValue) {
      const safeUrl =
        logoValue.startsWith('https://') ||
        logoValue.startsWith('http://') ||
        logoValue.startsWith('/') ||
        logoValue.startsWith('data:image/');
      if (!safeUrl || logoValue.length > 200_000) {
        throw shellError(400, 'invalid_logo_url', '图标地址仅支持 http(s)、站内路径或不超过 200KB 的图片数据');
      }
    }

    const copyright = patch.copyright !== undefined ? patch.copyright.trim().slice(0, 120) : current.copyright;
    const announcement = patch.announcement !== undefined ? patch.announcement.trim().slice(0, 300) : current.announcement;
    const announcementType = patch.announcementType ?? current.announcementType;
    if (!VALID_ANNOUNCEMENT_TYPES.has(announcementType)) {
      throw shellError(400, 'invalid_announcement_type', '不支持的公告级别');
    }

    const defaultPrimaryColor =
      patch.defaultPrimaryColor !== undefined ? patch.defaultPrimaryColor.trim() : current.defaultPrimaryColor;
    if (!/^#[0-9a-fA-F]{6}$/.test(defaultPrimaryColor)) {
      throw shellError(400, 'invalid_primary_color', '默认主题色必须是合法的 6 位十六进制颜色');
    }

    const defaultThemeMode = patch.defaultThemeMode ?? current.defaultThemeMode;
    if (!VALID_THEME_MODES.has(defaultThemeMode)) {
      throw shellError(400, 'invalid_theme_mode', '不支持的默认外观模式');
    }

    const defaultNavMode = patch.defaultNavMode ?? current.defaultNavMode;
    if (!VALID_NAV_MODES.has(defaultNavMode)) {
      throw shellError(400, 'invalid_nav_mode', '不支持的默认导航方式');
    }

    const next: TenantSettings = {
      tenantId: actor.tenantId,
      systemName,
      systemSubtitle,
      logoType,
      logoValue,
      copyright,
      watermarkEnabled:
        patch.watermarkEnabled !== undefined ? Boolean(patch.watermarkEnabled) : current.watermarkEnabled,
      announcement,
      announcementType,
      defaultPrimaryColor,
      defaultThemeMode,
      defaultNavMode,
      updatedAt: Date.now(),
    };
    await this.store.repo.saveTenantSettings(next);
    await this.access.recordAudit(actor, 'update-settings', actor.tenantId, `更新系统配置（${next.systemName}）`);
    return next;
  }

  async reset(actor: User): Promise<TenantSettings> {
    this.access.requireTenantAdmin(actor);
    await this.store.repo.deleteTenantSettings(actor.tenantId);
    await this.access.recordAudit(actor, 'reset-settings', actor.tenantId, '恢复默认系统配置');
    return this.defaultsFor(actor.tenantId);
  }
}
