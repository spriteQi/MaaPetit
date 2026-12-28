import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('unified page header contract', () => {
  it('renders an explicit visible page title and keeps navigation on the same header line', () => {
    const source = read('../src/components/ui/PageFrame.tsx');
    expect(source).toContain('title: string;');
    expect(source).toContain('navigation?: ReactNode;');
    expect(source).toContain('context?: ReactNode;');
    expect(source).toContain('actions?: ReactNode;');
    expect(source).toContain('aria-label={title}');
    expect(source).toContain('<h1 className="mp-page-title">{title}</h1>');
    expect(source).toContain('<div className="mp-page-header-nav">{navigation}</div>');
    expect(source).not.toContain('mp-page-header-navigation');
    expect(source).not.toContain('mp-page-header-row');
    expect(source).not.toContain('children: ReactNode;');
    const css = read('../src/maapetit.css');
    expect(css).not.toContain('--mp-page-nav-height');
    expect(css).not.toContain('.mp-page-header-navigation');
    expect(css).not.toContain('.mp-page-header-row');
    expect(css).not.toContain('.mp-page-header-left');
  });

  it('renders page chrome only from the shared header/button/status primitives', () => {
    const pageHeader = read('../src/components/ui/PageFrame.tsx');
    expect(pageHeader).toContain('export function PageHeader');
    for (const primitive of ['Button', 'ActionMenu', 'StatusBadge']) {
      expect(existsSync(new URL(`../src/components/ui/${primitive}.tsx`, import.meta.url))).toBe(true);
    }
    expect(read('../src/components/ui/StatusBadge.tsx')).toContain('export function ProgressSummary');
    const rootPages = [
      '../src/components/shell/DesktopMainWorkspace.tsx',
      '../src/components/TaskStatsPage.tsx',
      '../src/components/AggregatorPage.tsx',
      '../src/components/photoAlbum/PhotoAlbumHeader.tsx',
      '../src/components/ResidentAssistModal.tsx',
      '../src/components/handbook/AlbumControls.tsx',
    ];
    for (const path of rootPages) {
      expect(read(path), path).not.toMatch(/mp-(header-action|header-icon-action|ghost-icon)\b/);
    }
  });

  it('routes every root page either directly through PageHeader or through HandbookModal', () => {
    const rootPages = [
      '../src/components/shell/DesktopMainWorkspace.tsx',
      '../src/components/SettingsPage.tsx',
      '../src/components/TaskStatsPage.tsx',
      '../src/components/AggregatorPage.tsx',
      '../src/components/CropWorkbenchModal.tsx',
      '../src/components/FlowerWorkbenchModal.tsx',
      '../src/components/CookingWorkbenchModal.tsx',
      '../src/components/NeighborWorkbenchModal.tsx',
      '../src/components/CreatureWorkbenchModal.tsx',
      '../src/components/StarseaWorkbenchModal.tsx',
      '../src/components/ResidentAssistModal.tsx',
      '../src/components/photoAlbum/PhotoAlbumHeader.tsx',
    ];
    for (const path of rootPages) {
      const source = read(path);
      expect(
        source.includes('<PageHeader') || source.includes('<HandbookModal'),
        path,
      ).toBe(true);
    }
    expect(read('../src/components/handbook/HandbookUI.tsx')).toContain(
      'title={title}',
    );
  });

  it('keeps one page-navigation implementation and one segmented-control component', () => {
    expect(
      existsSync(
        new URL('../src/components/aggregator/AggregatorTabRail.tsx', import.meta.url),
      ),
    ).toBe(false);
    expect(read('../src/components/ui/FeaturePage.tsx')).not.toContain(
      'export function Segmented',
    );
    expect(read('../src/components/ui/TabRail.tsx')).toContain(
      "overflowMode?: 'scroll' | 'menu'",
    );
    const pageHeaderSource = read('../src/components/ui/PageFrame.tsx');
    expect(pageHeaderSource).toContain('export function PageHeaderTabs');
    expect(pageHeaderSource).toContain('overflowMode="menu"');
    for (const path of [
      '../src/components/SettingsPage.tsx',
      '../src/components/TaskStatsPage.tsx',
      '../src/components/AggregatorPage.tsx',
      '../src/components/CropWorkbenchModal.tsx',
      '../src/components/FlowerWorkbenchModal.tsx',
      '../src/components/CookingWorkbenchModal.tsx',
      '../src/components/CreatureWorkbenchModal.tsx',
      '../src/components/StarseaWorkbenchModal.tsx',
    ]) {
      expect(read(path), path).toContain('<PageHeaderTabs');
    }
    const stats = read('../src/components/TaskStatsPage.tsx');
    expect(stats).toContain('testId="stats-report-tab-rail"');
    expect(stats).toContain("overflowLabel={t('stats.page.reportKinds.label')}");
    expect(stats).toContain('flex min-w-0 flex-nowrap items-center gap-2');
    // The changelog switcher was the last hand-written tablist; it now shares
    // TabRail's selection indicator and overflow menu as well.
    const changelog = read('../src/components/ChangelogModal.tsx');
    expect(changelog).toContain('<TabRail<ChangelogTab>');
    expect(changelog).toContain('overflowMode="menu"');
    expect(changelog).not.toContain('role="tablist"');
  });
});
