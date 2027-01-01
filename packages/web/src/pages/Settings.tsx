import { useState, useMemo } from 'react';
import { OrganizationTab } from '../components/settings/OrganizationTab.js';
import { TeamTab } from '../components/settings/TeamTab.js';
import { ApiKeysTab } from '../components/settings/ApiKeysTab.js';
import { NotificationsTab } from '../components/settings/NotificationsTab.js';
import { CustomerNotificationLog } from '../components/settings/CustomerNotificationLog.js';
import { WebhooksTab } from '../components/settings/WebhooksTab.js';
import { BillingTab } from '../components/settings/BillingTab.js';
import { IntegrationsTab } from '../components/settings/IntegrationsTab.js';
import { PrivacyTab } from '../components/settings/PrivacyTab.js';
import { HealthDashboard } from '../components/settings/HealthDashboard.js';
import { CannabisTab } from '../components/settings/CannabisTab.js';
import { FloristTab } from '../components/settings/FloristTab.js';
import { PharmacyTab } from '../components/settings/PharmacyTab.js';
import { RestaurantTab } from '../components/settings/RestaurantTab.js';
import { GroceryTab } from '../components/settings/GroceryTab.js';
import { FurnitureTab } from '../components/settings/FurnitureTab.js';
import { useSettingsStore } from '../stores/settings.js';
import { C, F } from '../theme.js';

const BASE_TABS = [
  { id: 'organization', label: 'Shop' },
  { id: 'team', label: 'Team' },
  { id: 'notifications', label: 'Texts to customers' },
  { id: 'integrations', label: 'Connected shops' },
  { id: 'billing', label: 'Billing' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'api-keys', label: 'API keys' },
  { id: 'webhooks', label: 'Webhooks' },
  { id: 'health', label: 'System' },
] as const;

const INDUSTRY_TABS: Record<string, { id: TabId; label: string }> = {
  cannabis: { id: 'cannabis', label: 'Compliance' }, florist: { id: 'florist', label: 'Flowers' }, pharmacy: { id: 'pharmacy', label: 'Pharmacy' },
  restaurant: { id: 'restaurant', label: 'Restaurant' }, grocery: { id: 'grocery', label: 'Groceries' }, furniture: { id: 'furniture', label: 'Furniture' },
};

type TabId = (typeof BASE_TABS)[number]['id'] | 'cannabis' | 'florist' | 'pharmacy' | 'restaurant' | 'grocery' | 'furniture';

export function SettingsPage() {
  const [activeTab, setActiveTab] = useState<TabId>('organization');
  const [showLog, setShowLog] = useState(false);
  const { orgSettings } = useSettingsStore();

  const own = INDUSTRY_TABS[orgSettings?.industry ?? ''];
  const tabs = useMemo(() => (own ? [BASE_TABS[0], own, ...BASE_TABS.slice(1)] : [...BASE_TABS]), [own]);

  // When viewing the notification log, render it full-screen in the tab area
  if (activeTab === 'notifications' && showLog) {
    return (
      <div>
        <div style={{ marginBottom: 24 }}>
          <h2 style={{ fontFamily: F.display, fontSize: 24, marginBottom: 4 }}>Settings</h2>
          </div>
        <CustomerNotificationLog onBack={() => setShowLog(false)} />
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: 24 }}>
        <h2 style={{ fontFamily: F.display, fontSize: 24, marginBottom: 4 }}>Settings</h2>
      </div>

      <div className="settings-tabs" style={{
        display: 'flex', gap: 4, marginBottom: 24,
        borderBottom: `1px solid ${C.border}`, paddingBottom: 0,
        overflowX: 'auto',
      }}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => { setActiveTab(tab.id); setShowLog(false); }}
            style={{
              padding: '10px 20px',
              borderRadius: '8px 8px 0 0',
              border: 'none',
              borderBottom: activeTab === tab.id ? `2px solid ${C.accent}` : '2px solid transparent',
              background: activeTab === tab.id ? C.bg3 : 'transparent',
              color: activeTab === tab.id ? C.accentText : C.dim,
              cursor: 'pointer',
              fontFamily: F.body,
              fontSize: 14,
              fontWeight: activeTab === tab.id ? 600 : 400,
              transition: 'all 0.15s ease',
              whiteSpace: 'nowrap',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'organization' && <OrganizationTab />}
      {activeTab === 'team' && <TeamTab />}
      {activeTab === 'billing' && <BillingTab />}
      {activeTab === 'integrations' && <IntegrationsTab />}
      {activeTab === 'api-keys' && <ApiKeysTab />}
      {activeTab === 'notifications' && <NotificationsTab onViewLog={() => setShowLog(true)} />}
      {activeTab === 'webhooks' && <WebhooksTab />}
      {activeTab === 'privacy' && <PrivacyTab />}
      {activeTab === 'health' && <HealthDashboard />}
      {activeTab === 'cannabis' && <CannabisTab />}
      {activeTab === 'florist' && <FloristTab />}
      {activeTab === 'pharmacy' && <PharmacyTab />}
      {activeTab === 'restaurant' && <RestaurantTab />}
      {activeTab === 'grocery' && <GroceryTab />}
      {activeTab === 'furniture' && <FurnitureTab />}
    </div>
  );
}
