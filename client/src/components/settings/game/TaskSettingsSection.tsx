import { GameLanguageNotice } from '@/components/ui/GameLanguageNotice';
import { useSettingMatch } from '@/components/settings/settingFilter';
import { DisclosureSummary } from '@/components/ui/Disclosure';
import { useAppStore } from '@/stores/appStore';
import { isWindowsOS } from '@/utils/paths';
import { getInterfaceLangKey } from '@/i18n';
import { OptionEditor } from '../../OptionEditor';
import { HelpTip } from '@/components/ui/HelpTip';

function resolveSettingsText(
  text: string | undefined,
  fallback: string | undefined,
  translations: Record<string, string>,
): string {
  if (!text) return fallback || '';
  if (!text.startsWith('$')) return text;
  const key = text.slice(1);
  return translations[key] || key;
}

const defaultPickupFilters = new Set([
  'AssistPickupAllowPick', 'AssistPickupAllowHarvest', 'AssistPickupAllowSnowball', 'AssistPickupAllowOpen',
]);

function TaskOptionCard({ optionKey, instanceId }: { optionKey: string; instanceId?: string }) {
  return (
    <div className="px-4 py-3 border-t border-border first:border-t-0">
      <OptionEditor instanceId={instanceId} optionKey={optionKey} globalScope />
      {defaultPickupFilters.has(optionKey) && <GameLanguageNotice evidence="chinese-text" />}
    </div>
  );
}

interface TaskSettingsProps {
  sectionNames: readonly string[];
  includeOption?: (key: string) => boolean;
  embedded?: boolean;
  /** The search key of the card these rows sit in: a search that finds the card shows its rows too. */
  cardKey?: string;
  /** Optional card heading override when a single interface section is split across pages. */
  titleOverride?: string;
}
export function TaskSettingsSection({ sectionNames, includeOption, embedded, cardKey, titleOverride }: TaskSettingsProps) {
  const show = useSettingMatch();
  const project = useAppStore((state) => state.projectInterface);
  const backendOS = useAppStore((state) => state.backendOS);
  const translations =
    useAppStore((state) => state.interfaceTranslations[getInterfaceLangKey(state.language)]) ?? {};
  const instanceId = useAppStore((state) => state.activeInstanceId);
  const controller =
    useAppStore(
      (state) => state.instances.find((i) => i.id === state.activeInstanceId)?.controllerName,
    ) ?? project?.controller[0]?.name;
  return (
    <>
      {project?.setting?.map((section) => {
        if (!sectionNames.includes(section.name)) return null;
        if (section.name === 'macos_host' && controller !== 'petit_macos') return null;
        const keys = (section.option ?? []).filter(
          (key) =>
            project.option?.[key] &&
            (show(key) || (cardKey !== undefined && show(cardKey))) &&
            (!includeOption || includeOption(key)) &&
            (isWindowsOS(backendOS) || (key !== 'TaskKeepAwake' && key !== 'TaskUidMask')),
        );
        if (!keys.length) return null;
        const rows = keys.map((key) => (
          <TaskOptionCard key={key} optionKey={key} instanceId={instanceId ?? undefined} />
        ));
        if (embedded) {
          return <div key={section.name} className="border-b border-border last:border-b-0">{rows}</div>;
        }
        const description = resolveSettingsText(section.description, undefined, translations);
        return (
          <details key={section.name} open={!show() || (section.default_expand ?? true)} className="mp-card">
            <DisclosureSummary className="px-4 py-3 text-sm font-semibold text-text-primary">
              {titleOverride ?? resolveSettingsText(section.label, section.name, translations)}{' '}
              {section.name === 'rhythm_assist' && <GameLanguageNotice evidence="required" />}
              {description && <HelpTip alwaysVisible content={description} />}
            </DisclosureSummary>
            <div className="border-t border-border">{rows}</div>
          </details>
        );
      })}
    </>
  );
}
