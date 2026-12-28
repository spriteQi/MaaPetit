import { TaskGameLanguageNotice } from '@/components/ui/GameLanguageNotice';
import { DisclosureChevron } from '@/components/ui/Disclosure';
import { RedeemCodesPanel } from '@/components/RedeemCodesPanel';
import {
  GripVertical,
  X,
  AlertCircle,
  Play,
  ChevronsDown,
  MoreHorizontal,
  Copy,
  Trash2,
  SlidersHorizontal,
  Pencil,
} from 'lucide-react';
import { MobileSheet } from '@/components/shell/MobileSheet';
import { ContextMenu } from '@/components/ContextMenu';
import { Tooltip } from '@/components/ui/Tooltip';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { InlineNameEditor } from '@/components/listItemShared';
import { TriStateCheckbox } from '@/components/ui/TriStateCheckbox';
import { stripInlineRichText } from '@/utils/richText';
import clsx from 'clsx';
import { getStatusIndicatorClass } from './taskState';
import { TaskMedallion } from './TaskMedallion';
import { OptionPreviewTag } from './OptionPreviewTag';
import { DescriptionContent } from './DescriptionContent';
import { OptionListRenderer } from './OptionListRenderer';
import { useTaskRow, type TaskItemProps } from './useTaskRow';

export function TaskItem({
  instanceId,
  task,
  desktopMode = false,
  isSelected = false,
  onSelect,
}: TaskItemProps) {
  const {
    accountError,
    t,
    completedPeriod,
    periodLabel,
    isRedeemTask,
    redeemCustomCodesText,
    redeemBadge,
    isEditing,
    setIsEditing,
    showDeleteConfirm,
    setShowDeleteConfirm,
    editName,
    setEditName,
    setTaskRunOnce,
    toggleTaskExpanded,
    removeTaskFromInstance,
    confirmBeforeDelete,
    duplicateTask,
    showOptionPreview,
    taskRunStatus,
    isInstanceRunning,
    taskDef,
    currentControllerName,
    currentResourceName,
    isIncompatible,
    isRunBlocked,
    incompatibleReason,
    supportedControllerHint,
    isCompact,
    canEditOptions,
    canReorder,
    canDelete,
    isAnimating,
    isMobile,
    mobileActionOpen,
    setMobileActionOpen,
    menuState,
    hideMenu,
    resolvedDescription,
    attributes,
    listeners,
    setActivatorNodeRef,
    isDragging,
    style,
    setRefs,
    originalLabel,
    displayName,
    hasOptions,
    hasDescription,
    canExpand,
    optionPreviews,
    checkboxState,
    handleCheckboxClick,
    handleCheckboxContextMenu,
    handleRunFromHere,
    handleRunSingle,
    handleNameClick,
    handleSaveEdit,
    handleCancelEdit,
    handleContextMenu,
  } = useTaskRow({ instanceId, task, desktopMode, isSelected, onSelect });
  if (!taskDef) return null;

  // 紧凑模式：只显示最简化的任务项（桌面模式仍支持点击与键盘选择右侧详情）
  if (isCompact) {
    return (
      <div
        ref={setRefs}
        style={style}
        onClick={desktopMode ? () => onSelect?.() : undefined}
        onContextMenu={handleContextMenu}
        className={clsx(
          'group rounded-xl border overflow-hidden transition-all duration-200',
          desktopMode && isSelected
            ? 'mp-row-selected border-transparent'
            : 'bg-bg-secondary/50 border-border/50',
          desktopMode && 'cursor-pointer',
          isDragging && 'shadow-lg opacity-50',
          completedPeriod && 'opacity-60',
          isAnimating && 'animate-task-slide-in',
        )}
      >
        <div className="flex items-center gap-2 px-3 py-1.5">
          {/* 复选框 - 紧凑模式下禁用 */}
          <label
            onClick={(e) => e.stopPropagation()}
            className="flex items-center cursor-not-allowed opacity-40"
          >
            <input
              type="checkbox"
              aria-label={displayName}
              checked={false}
              disabled
              className="w-3.5 h-3.5 rounded border-border-strong cursor-not-allowed"
            />
          </label>

          {/* 任务名称 - 紧凑显示 */}
          {desktopMode ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect?.();
              }}
              aria-pressed={isSelected}
              className="flex-1 min-w-0 text-left text-xs text-text-muted/80 hover:text-text-primary truncate"
            >
              {displayName}
            </button>
          ) : (
            <span className="text-xs text-text-muted/70 truncate">{displayName}</span>
          )}
          {periodLabel && <span className="ml-auto text-caption text-text-muted shrink-0">{periodLabel}</span>}
        </div>

        {/* 右键菜单 */}
        {menuState.isOpen && (
          <ContextMenu items={menuState.items} position={menuState.position} onClose={hideMenu} />
        )}
      </div>
    );
  }

  // Desktop Artideck flat borderless .q-row (02a-idle / 02b-running)
  if (desktopMode) {
    const isDimmed = !task.enabled && !task.runOnce && taskRunStatus === 'idle';
    const desktopSummary = optionPreviews
      .slice(0, 3)
      .map((p) =>
        p.type === 'switch'
          ? `${stripInlineRichText(p.label)}: ${p.value}`
          : stripInlineRichText(p.value),
      )
      .join(' · ');

    return (
      <>
      <div
        ref={setRefs}
        style={style}
        onMouseDown={canReorder && !isEditing ? (event) => listeners?.onMouseDown?.(event) : undefined}
        onTouchStart={canReorder && !isEditing ? (event) => listeners?.onTouchStart?.(event) : undefined}
        onClick={() => onSelect?.()}
        onContextMenu={handleContextMenu}
        className={clsx(
          'group relative min-h-[56px] px-2.5 py-2 rounded-md flex items-center gap-2.5 transition-colors select-none mp-touch-no-callout',
          canReorder && !isEditing ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
          isSelected ? 'mp-row-selected' : 'hover:bg-bg-hover',
          isDragging && 'shadow-lg ring-2 ring-accent/60 bg-bg-elevated z-10',
          (completedPeriod || isIncompatible) && 'opacity-60',
          isAnimating && 'animate-task-slide-in',
        )}
      >
        {canReorder && !isEditing && (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            onKeyDown={(event) => listeners?.onKeyDown?.(event)}
            onClick={(event) => event.stopPropagation()}
            aria-label={`${t('taskList.dragToReorder')} · ${displayName}`}
            className="shrink-0 cursor-grab text-text-muted opacity-25 group-hover:opacity-100 focus-visible:opacity-100 hover:text-accent"
          >
            <GripVertical className="size-4" />
          </button>
        )}
        <span role="status" className="sr-only">
          {taskRunStatus !== 'idle' && `${displayName} · ${t(`taskItem.status.${taskRunStatus}`)}`}
        </span>
        <div
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className={clsx(
            'flex items-center relative shrink-0',
            (isInstanceRunning || isIncompatible) && 'opacity-55',
          )}
          data-mp-tooltip={
            isIncompatible
              ? incompatibleReason
              : checkboxState === 'once'
                ? t('taskItem.runOnceHint')
                : undefined
          }
        >
          {taskRunStatus === 'running' ? (
            <span className="w-4 h-4 inline-flex items-center justify-center">
              <span className="w-2.5 h-2.5 rounded-full bg-accent task-running-indicator" />
            </span>
          ) : (
            <TriStateCheckbox
              state={checkboxState}
              ariaLabel={displayName}
              onToggleOnce={() => setTaskRunOnce(instanceId, task.id, !task.runOnce)}
              title={checkboxState === 'once' ? `${displayName} · ${t('taskItem.runOnceHint')}` : displayName}
              disabled={isInstanceRunning || isIncompatible}
              onClick={handleCheckboxClick}
              onContextMenu={handleCheckboxContextMenu}
            />
          )}
          {isIncompatible && (
            <AlertCircle className="w-3 h-3 text-warning absolute -top-1 -right-1 pointer-events-none" />
          )}
        </div>

        <TaskMedallion taskName={task.taskName} size="sm" dimmed={isDimmed} />

        <div className={clsx('flex-1 min-w-0 flex flex-col justify-center', isDimmed && 'opacity-[var(--mp-dimmed-task-opacity,0.65)]')}>
          {isEditing ? (
            <div onClick={(e) => e.stopPropagation()}>
              <InlineNameEditor
                value={editName}
                onChange={setEditName}
                onSave={handleSaveEdit}
                onCancel={handleCancelEdit}
                placeholder={originalLabel}
              />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  data-task-select={task.id}
                  onClick={handleNameClick}
                  aria-pressed={desktopMode ? isSelected : Boolean(task.enabled)}
                  data-mp-tooltip={isIncompatible ? incompatibleReason : displayName}
                  className={clsx(
                    'min-w-0 text-left text-reading leading-5 truncate rounded focus-visible:outline-2 focus-visible:outline-accent',
                    isSelected ? 'font-semibold text-text-primary' : 'font-medium',
                    completedPeriod || isIncompatible
                      ? 'text-text-muted'
                      : task.enabled
                        ? 'text-text-primary'
                        : task.runOnce
                          ? 'text-accent'
                          : 'text-text-secondary font-normal',
                  )}
                >
                  {displayName}
                </button>
                <TaskGameLanguageNotice taskName={task.taskName} />
                {periodLabel && (
                  <span
                    className="shrink-0 text-caption text-text-muted rounded-md bg-bg-panel px-1.5 py-0.5"
                    data-mp-tooltip={
                      accountError
                        ? t('taskItem.accountStateFailed', { error: accountError })
                        : completedPeriod
                          ? t('taskItem.accountSkipHint')
                          : t('taskItem.accountRecheckHint')
                    }
                  >
                    {accountError ? t('taskItem.accountStateFailedShort') : periodLabel}
                  </span>
                )}
                {redeemBadge && (
                  <span
                    className={clsx(
                      'shrink-0 text-caption rounded-md px-1.5 py-0.5 tabular-nums',
                      redeemBadge.pending
                        ? 'bg-accent/15 text-accent font-medium'
                        : 'bg-bg-panel text-text-muted',
                    )}
                    data-mp-tooltip={redeemBadge.tooltip}
                  >
                    {redeemBadge.label}
                  </span>
                )}
              </div>
              {isIncompatible ? (
                <span className="inline-flex items-center gap-1 text-body text-warning truncate mt-0.5">
                  <AlertCircle className="w-3 h-3 shrink-0" />
                  <span className="truncate">{incompatibleReason}</span>
                </span>
              ) : (
                showOptionPreview &&
                desktopSummary && (
                  <p className="text-body leading-4 text-text-muted truncate mt-0.5">
                    {desktopSummary}{optionPreviews.length > 3 && ` +${optionPreviews.length - 3}`}
                  </p>
                )
              )}
            </>
          )}
        </div>

        {!isEditing && (
          <div
            className="shrink-0 flex items-center gap-1"
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          >
            {taskRunStatus !== 'idle' ? (
              <span
                className={clsx(
                  'text-body font-medium whitespace-nowrap',
                  !isMobile && 'group-hover:hidden',
                  taskRunStatus === 'running'
                    ? 'text-accent font-semibold'
                    : taskRunStatus === 'succeeded'
                      ? 'text-success'
                      : taskRunStatus === 'failed'
                        ? 'text-error'
                        : 'text-text-muted',
                )}
              >
                {t(`taskItem.status.${taskRunStatus}`)}
              </span>
            ) : (
              isMobile && !task.enabled &&
              !task.runOnce && (
                <span className="text-body text-text-muted/80 whitespace-nowrap">
                  {t('redesign.mobile.disabled', '未启用')}
                </span>
              )
            )}
            {isMobile ? (
              <button
                type="button"
                aria-label={t('redesign.mobile.taskActions', '任务操作')}
                data-mp-tooltip={t('redesign.mobile.taskActions', '任务操作')}
                onClick={(e) => {
                  e.stopPropagation();
                  setMobileActionOpen(true);
                }}
                className="w-7 h-7 rounded-sm border border-border bg-bg-panel/70 text-text-secondary hover:bg-bg-hover hover:text-text-primary inline-flex items-center justify-center shrink-0 transition-colors"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            ) : (
              <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5">
                {([[Play, t('contextMenu.runSingleTask'), handleRunSingle], [ChevronsDown, t('contextMenu.runFromHere'), handleRunFromHere]] as const).map(([Icon, label, run]) => (
                  <Tooltip key={label} content={label}>
                    <button
                      type="button"
                      aria-label={label}
                      disabled={isRunBlocked}
                      onClick={(event) => {
                        event.stopPropagation();
                        void run();
                      }}
                      className="rounded-md p-1 text-text-muted transition-colors hover:bg-bg-hover hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  </Tooltip>
                ))}
                {canDelete && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!confirmBeforeDelete) {
                        removeTaskFromInstance(instanceId, task.id);
                        return;
                      }
                      setShowDeleteConfirm(true);
                    }}
                    className="p-1 rounded-md text-text-muted hover:bg-error/10 hover:text-error transition-colors"
                    data-mp-tooltip="" aria-label={t('taskItem.remove')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        </div>

        {isMobile && mobileActionOpen && (
          <MobileSheet
            open={mobileActionOpen}
            onClose={() => setMobileActionOpen(false)}
            title={displayName}
            subtitle={
              task.enabled
                ? t('redesign.mobile.enabled', '已启用')
                : t('redesign.mobile.disabled', '未启用')
            }
            maxHeight="72dvh"
          >
            <div className="divide-y divide-border py-1">
              <button
                type="button"
                disabled={isRunBlocked}
                onClick={() => {
                  setMobileActionOpen(false);
                  void handleRunSingle();
                }}
                className="w-full h-11 px-4 flex items-center gap-3 text-reading font-medium text-text-primary hover:bg-bg-hover disabled:opacity-45 disabled:cursor-not-allowed text-left"
              >
                <Play className="w-4 h-4 text-accent shrink-0" />
                <span>{t('contextMenu.runSingleTask')}</span>
              </button>
              <button
                type="button"
                disabled={isRunBlocked}
                onClick={() => {
                  setMobileActionOpen(false);
                  void handleRunFromHere();
                }}
                className="w-full h-11 px-4 flex items-center gap-3 text-reading font-medium text-text-primary hover:bg-bg-hover disabled:opacity-45 disabled:cursor-not-allowed text-left"
              >
                <ChevronsDown className="w-4 h-4 text-accent shrink-0" />
                <span>{t('contextMenu.runFromHere')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileActionOpen(false);
                  onSelect?.();
                }}
                className="w-full h-11 px-4 flex items-center gap-3 text-reading font-medium text-text-primary hover:bg-bg-hover text-left"
              >
                <SlidersHorizontal className="w-4 h-4 text-text-secondary shrink-0" />
                <span>{t('taskItem.options', '查看与编辑参数')}</span>
              </button>
              <button
                type="button"
                disabled={isInstanceRunning}
                onClick={() => {
                  setMobileActionOpen(false);
                  duplicateTask(instanceId, task.id);
                }}
                className="w-full h-11 px-4 flex items-center gap-3 text-reading font-medium text-text-primary hover:bg-bg-hover disabled:opacity-45 disabled:cursor-not-allowed text-left"
              >
                <Copy className="w-4 h-4 text-text-secondary shrink-0" />
                <span>{t('contextMenu.duplicateTask')}</span>
              </button>
              <button
                type="button"
                disabled={isInstanceRunning}
                onClick={() => {
                  setMobileActionOpen(false);
                  setEditName(task.customName || '');
                  setIsEditing(true);
                }}
                className="w-full h-11 px-4 flex items-center gap-3 text-reading font-medium text-text-primary hover:bg-bg-hover disabled:opacity-45 disabled:cursor-not-allowed text-left"
              >
                <Pencil className="w-4 h-4 text-text-secondary shrink-0" />
                <span>{t('contextMenu.renameTask')}</span>
              </button>
              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOpen(false);
                    if (!confirmBeforeDelete) {
                      removeTaskFromInstance(instanceId, task.id);
                      return;
                    }
                    setShowDeleteConfirm(true);
                  }}
                  className="w-full h-11 px-4 flex items-center gap-3 text-reading font-medium text-error hover:bg-error/10 text-left"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span>{t('contextMenu.deleteTask')}</span>
                </button>
              )}
            </div>
          </MobileSheet>
        )}

        {menuState.isOpen && (
          <ContextMenu items={menuState.items} position={menuState.position} onClose={hideMenu} />
        )}

        <ConfirmDialog
          open={showDeleteConfirm}
          title={t('taskItem.removeConfirmTitle')}
          message={t('taskItem.removeConfirmMessage')}
          cancelText={t('common.cancel')}
          confirmText={t('common.delete')}
          destructive
          onCancel={() => setShowDeleteConfirm(false)}
          onConfirm={() => {
            setShowDeleteConfirm(false);
            removeTaskFromInstance(instanceId, task.id);
          }}
        />
      </>
    );
  }

  return (
    <div
      ref={setRefs}
      style={style}
      onClick={desktopMode ? () => onSelect?.() : undefined}
      onContextMenu={handleContextMenu}
      className={clsx(
        'group rounded-xl border transition-all relative overflow-hidden',
        desktopMode && isSelected
          ? 'mp-row-selected border-transparent'
          : 'bg-bg-elevated border-border hover:border-border-strong',
        desktopMode && 'cursor-pointer',
        isDragging && 'shadow-lg opacity-50',
        (completedPeriod || isIncompatible) && 'opacity-55',
        taskRunStatus === 'running' && 'task-item-running',
        isAnimating && 'animate-task-slide-in',
      )}
    >
      {/* 任务状态指示器（左侧竖条） */}
      {taskRunStatus !== 'idle' && (
        <div
          className={clsx(
            'absolute left-0 top-0 bottom-0 w-1.5 transition-colors',
            getStatusIndicatorClass(taskRunStatus),
          )}
          data-mp-tooltip={t(`taskItem.status.${taskRunStatus}`)}
        />
      )}

      {/* 任务头部 */}
      <div className="flex items-center gap-2 p-3">
        {/* 拖拽手柄 */}
        <div
          ref={setActivatorNodeRef}
          {...(canReorder ? attributes : {})}
          aria-label={`${t('taskList.dragToReorder')} · ${displayName}`}
          {...(canReorder ? listeners : {})}
          className={clsx(
            'p-1 rounded-lg',
            canReorder
              ? 'cursor-grab active:cursor-grabbing hover:bg-bg-hover'
              : 'cursor-not-allowed opacity-30',
          )}
        >
          <GripVertical className="w-4 h-4 text-text-muted" />
        </div>

        {/* 启用复选框 - 运行时或不兼容时禁用 */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={clsx(
            'flex items-center relative',
            isInstanceRunning || isIncompatible ? 'opacity-50' : '',
          )}
          data-mp-tooltip={
            isIncompatible
              ? incompatibleReason
              : checkboxState === 'once'
                ? t('taskItem.runOnceHint')
                : undefined
          }
        >
          <TriStateCheckbox
            state={checkboxState}
            ariaLabel={displayName}
            onToggleOnce={() => setTaskRunOnce(instanceId, task.id, !task.runOnce)}
            title={checkboxState === 'once' ? `${displayName} · ${t('taskItem.runOnceHint')}` : displayName}
            disabled={isInstanceRunning || isIncompatible}
            onClick={handleCheckboxClick}
            onContextMenu={handleCheckboxContextMenu}
          />
          {/* 不兼容警告图标 */}
          {isIncompatible && (
            <AlertCircle className="w-3.5 h-3.5 text-warning absolute -top-1 -right-1 pointer-events-none" />
          )}
        </div>

        {/* 任务名称 + 展开/摘要区域容器 */}
        <div
          className={clsx(
            'flex-1 min-w-0',
            desktopMode ? 'flex flex-col justify-center gap-0.5' : 'flex items-center',
          )}
        >
          {isEditing ? (
            <InlineNameEditor
              value={editName}
              onChange={setEditName}
              onSave={handleSaveEdit}
              onCancel={handleCancelEdit}
              placeholder={originalLabel}
            />
          ) : desktopMode ? (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  data-task-select={task.id}
                  onClick={handleNameClick}
                  aria-pressed={desktopMode ? isSelected : Boolean(task.enabled)}
                  data-mp-tooltip={isIncompatible ? incompatibleReason : displayName}
                  className={clsx(
                    'min-w-0 text-left text-sm font-medium truncate rounded focus-visible:outline-2 focus-visible:outline-accent',
                    completedPeriod || isIncompatible
                      ? 'text-text-muted'
                      : task.enabled
                        ? 'text-text-primary'
                        : task.runOnce
                          ? 'text-accent'
                          : 'text-text-muted',
                  )}
                >
                  {displayName}
                </button>
                <TaskGameLanguageNotice taskName={task.taskName} />
                {periodLabel && (
                  <span
                    className="shrink-0 text-caption text-text-muted rounded-md bg-bg-panel px-1.5 py-0.5"
                    data-mp-tooltip={
                      accountError
                        ? t('taskItem.accountStateFailed', { error: accountError })
                        : completedPeriod
                          ? t('taskItem.accountSkipHint')
                          : t('taskItem.accountRecheckHint')
                    }
                  >
                    {accountError ? t('taskItem.accountStateFailedShort') : periodLabel}
                  </span>
                )}
                {redeemBadge && (
                  <span
                    className={clsx(
                      'shrink-0 text-caption rounded-md px-1.5 py-0.5 tabular-nums',
                      redeemBadge.pending
                        ? 'bg-accent/15 text-accent font-medium'
                        : 'bg-bg-panel text-text-muted',
                    )}
                    data-mp-tooltip={redeemBadge.tooltip}
                  >
                    {redeemBadge.label}
                  </span>
                )}
              </div>
              {isIncompatible ? (
                <span className="inline-flex items-center gap-1 text-xs text-warning truncate">
                  <AlertCircle className="w-3 h-3 shrink-0" />
                  <span className="truncate">{incompatibleReason}</span>
                </span>
              ) : (
                showOptionPreview &&
                optionPreviews.length > 0 && (
                  <p className="text-xs text-text-muted truncate">
                    {optionPreviews
                      .slice(0, 2)
                      .map((p) =>
                        p.type === 'switch'
                          ? `${stripInlineRichText(p.label)}: ${p.value}`
                          : `${stripInlineRichText(p.label)}: ${stripInlineRichText(p.value)}`,
                      )
                      .join(' · ')}
                    {optionPreviews.length > 2 && ` +${optionPreviews.length - 2}`}
                  </p>
                )
              )}
            </>
          ) : (
            <>
              {/* 任务名称：桌面端单击聚焦右侧详情，移动端单击切换选中 */}
              <button
                type="button"
                className={clsx(
                  'flex items-center gap-1 min-w-0 overflow-hidden',
                  canExpand && !desktopMode && 'max-w-[45%] shrink-0',
                  !desktopMode && (isInstanceRunning || isIncompatible)
                    ? 'cursor-not-allowed'
                    : 'cursor-pointer',
                )}
                data-task-select={task.id}
                onClick={handleNameClick}
                aria-pressed={desktopMode ? isSelected : Boolean(task.enabled)}
                data-mp-tooltip={
                  isIncompatible
                    ? incompatibleReason
                    : desktopMode
                      ? displayName
                      : t('taskItem.clickToToggle')
                }
              >
                <span
                  className={clsx(
                    'min-w-0 text-sm font-medium truncate',
                    completedPeriod || isIncompatible ? 'text-text-muted' : task.enabled
                      ? 'text-text-primary'
                      : task.runOnce
                        ? 'text-accent'
                        : 'text-text-muted',
                  )}
                >
                  {displayName}
                </span>
                <TaskGameLanguageNotice taskName={task.taskName} />
                {periodLabel && (
                  <span className="shrink-0 text-caption text-text-muted rounded-lg bg-bg-tertiary px-1.5 py-0.5"
                    data-mp-tooltip={accountError ? t('taskItem.accountStateFailed', { error: accountError }) : completedPeriod ? t('taskItem.accountSkipHint') : t('taskItem.accountRecheckHint')}>
                    {accountError ? t('taskItem.accountStateFailedShort') : periodLabel}
                  </span>
                )}
                {redeemBadge && (
                  <span
                    className={clsx(
                      'shrink-0 text-caption rounded-lg px-1.5 py-0.5 tabular-nums',
                      redeemBadge.pending
                        ? 'bg-accent/15 text-accent font-medium'
                        : 'bg-bg-tertiary text-text-muted',
                    )}
                    data-mp-tooltip={redeemBadge.tooltip}
                  >
                    {redeemBadge.label}
                  </span>
                )}
                {task.customName && (
                  <span className="min-w-0 truncate text-xs text-text-muted">
                    ({originalLabel})
                  </span>
                )}
              </button>

              {/* 不带选项的任务：直接显示不兼容警告 */}
              {!canExpand && isIncompatible && (
                <div className="flex-1 flex items-center gap-1.5 mx-2 overflow-hidden">
                  <Tooltip content={supportedControllerHint || undefined}>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-xs text-warning">
                      <AlertCircle className="w-3 h-3" />
                      {incompatibleReason}
                    </span>
                  </Tooltip>
                </div>
              )}

              {/* 展开/折叠点击区域（桌面端仅做摘要展示与选中引导，不展开行内手风琴） */}
              {canExpand && (
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={task.expanded}
                  aria-label={t(task.expanded ? 'taskItem.collapse' : 'taskItem.expand')}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
                    event.preventDefault();
                    event.currentTarget.click();
                  }}
                  onClick={(e) => {
                    if (desktopMode) {
                      e.stopPropagation();
                      onSelect?.();
                    } else {
                      toggleTaskExpanded(instanceId, task.id);
                    }
                  }}
                  className="flex-1 min-w-0 flex items-center self-stretch min-h-[28px] cursor-pointer"
                  data-mp-tooltip={
                    desktopMode
                      ? undefined
                      : task.expanded
                        ? t('taskItem.collapse')
                        : t('taskItem.expand')
                  }
                >
                  {/* 选项预览标签 */}
                  {(desktopMode || !task.expanded) && (
                    <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 mx-2 py-0.5">
                      {isIncompatible ? (
                        <Tooltip content={supportedControllerHint || undefined}>
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-xs text-warning">
                            <AlertCircle className="w-3 h-3" />
                            {incompatibleReason}
                          </span>
                        </Tooltip>
                      ) : (
                        showOptionPreview &&
                        optionPreviews.length > 0 &&
                        optionPreviews.slice(0, desktopMode ? 2 : optionPreviews.length).map((preview) => (
                          <OptionPreviewTag
                            key={preview.key}
                            label={preview.label}
                            value={preview.value}
                            type={preview.type}
                          />
                        ))
                      )}
                    </div>
                  )}
                  {/* 展开/折叠箭头 */}
                  {!desktopMode && (
                    <div className="flex shrink-0 items-center justify-end pl-2 ml-auto">
                      <DisclosureChevron expanded={!!task.expanded} />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* 单独运行与从此处运行 */}
        {!isEditing && (
          <div className="flex shrink-0 items-center gap-0.5">
            {([[Play, t('contextMenu.runSingleTask'), handleRunSingle], [ChevronsDown, t('contextMenu.runFromHere'), handleRunFromHere]] as const).map(([Icon, label, run]) =>
              <Tooltip key={label} content={label}>
                <button type="button" aria-label={label} disabled={isInstanceRunning || isIncompatible}
                  onClick={(event) => { event.stopPropagation(); void run(); }}
                  className="rounded-lg p-1 text-text-muted transition-colors hover:bg-bg-hover hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-text-muted">
                  <Icon className="h-4 w-4" />
                </button>
              </Tooltip>)}
          </div>
        )}

        {/* 删除按钮 - hover 时显示，运行时隐藏 */}
        {!isEditing && canDelete && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (!confirmBeforeDelete) {
                removeTaskFromInstance(instanceId, task.id);
                return;
              }
              setShowDeleteConfirm(true);
            }}
            className={clsx(
              'p-1 rounded-lg opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all',
              'text-text-muted hover:bg-error/10 hover:text-error',
            )}
            data-mp-tooltip="" aria-label={t('taskItem.remove')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* 展开面板（描述和/或选项）- 桌面分栏模式下移至右侧 TaskDetailPanel */}
      {canExpand && !desktopMode && (
        <div
          className="grid transition-[grid-template-rows] duration-150 ease-out"
          inert={!task.expanded}
          style={{ gridTemplateRows: task.expanded ? '1fr' : '0fr' }}
        >
          <div className={clsx('min-h-0', task.expanded ? 'overflow-visible' : 'overflow-hidden')}>
            <div className="border-t border-border bg-bg-primary px-4 py-3 rounded-b-xl">
              {hasDescription && (
                <div className={clsx('text-xs leading-relaxed', (hasOptions || isIncompatible) && 'mb-3')}>
                  <DescriptionContent
                    html={resolvedDescription.html}
                    loading={resolvedDescription.loading}
                    type={resolvedDescription.type}
                    loaded={resolvedDescription.loaded}
                    error={resolvedDescription.error}
                  />
                </div>
              )}
              {/* 不兼容提示 - 独立于选项列表显示 */}
              {isIncompatible && (
                <Tooltip content={supportedControllerHint || undefined}>
                  <div
                    className={clsx(
                      'flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-warning/10 text-warning text-xs',
                      hasOptions && 'mb-3',
                    )}
                  >
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>{incompatibleReason}</span>
                  </div>
                </Tooltip>
              )}
              {/* 选项列表 - 仅在有选项时显示 */}
              {hasOptions && (
                <OptionListRenderer
                  instanceId={instanceId}
                  taskId={task.id}
                  optionKeys={taskDef.option || []}
                  optionValues={task.optionValues}
                  disabled={!canEditOptions || isIncompatible}
                  currentControllerName={currentControllerName}
                  currentResourceName={currentResourceName}
                />
              )}
              {isRedeemTask && (
                <RedeemCodesPanel
                  compact
                  customCodesText={redeemCustomCodesText}
                  disabled={!canEditOptions || isIncompatible}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* 右键菜单 */}
      {menuState.isOpen && (
        <ContextMenu items={menuState.items} position={menuState.position} onClose={hideMenu} />
      )}

      {/* 删除确认弹窗 */}
      <ConfirmDialog
        open={showDeleteConfirm}
        title={t('taskItem.removeConfirmTitle')}
        message={t('taskItem.removeConfirmMessage')}
        cancelText={t('common.cancel')}
        confirmText={t('common.delete')}
        destructive
        onCancel={() => setShowDeleteConfirm(false)}
        onConfirm={() => {
          setShowDeleteConfirm(false);
          removeTaskFromInstance(instanceId, task.id);
        }}
      />
    </div>
  );
}
